import { describe, it } from "node:test";
import assert from "node:assert";

/**
 * Tests for recent bug fixes (January 2026)
 * - HAFAS API compatibility (array vs object with .departures)
 * - Null handling for departure.when
 * - lastUpdate timestamp display
 */

const DepartureFetcher = (await import("../core/DepartureFetcher.mjs")).default;
const { formatRemarkText } = await import("../core/PtTableBodyBuilder.mjs");

// =============================================================================
// Helper functions
// =============================================================================

function createDeparture (overrides = {}) {
  const now = new Date();
  const when = new Date(now.getTime() + 15 * 60 * 1000);

  return {
    tripId: "trip-123",
    when: when.toISOString(),
    plannedWhen: when.toISOString(),
    delay: 0,
    direction: "Hauptbahnhof",
    line: {
      id: "line-1",
      name: "STR 11",
      product: "tram"
    },
    stop: {
      id: "8012202",
      name: "Test Station"
    },
    ...overrides
  };
}

function createFetcher (configOverrides = {}) {
  const defaultConfig = {
    identifier: "test-fetcher",
    hafasProfile: "db",
    stationID: "8012202",
    timeToStation: 10,
    timeInFuture: 60,
    directions: [],
    ignoredLines: [],
    ignoreRelatedStations: false,
    excludedTransportationTypes: [],
    includedTransportationTypes: ["tram", "bus", "suburban"],
    maxReachableDepartures: 7,
    maxUnreachableDepartures: 3
  };

  return new DepartureFetcher({ ...defaultConfig, ...configOverrides });
}

describe("formatRemarkText", () => {
  it("renders null and empty warning values as empty text", () => {
    assert.strictEqual(formatRemarkText(null), "");
    assert.strictEqual(formatRemarkText(undefined), "");
  });

  it("renders HTML warning lists as one-line plain text", () => {
    const originalDOMParser = globalThis.DOMParser;

    globalThis.DOMParser = class {
      parseFromString (html) {
        this.html = html;

        return {
          querySelectorAll: () => [],
          createTextNode: (value) => value,
          body: {
            textContent: this.html
              .replace(/<\s*li\b[^>]*>/giu, " · ")
              .replace(/<\s*br\s*\/?\s*>/giu, " ")
              .replace(/<[^>]*>/gu, " ")
              .replace(/&amp;/gu, "&")
          }
        };
      }
    };

    try {
      assert.strictEqual(
        formatRemarkText("<B>Info:</B><UL><LI>Track 1 &amp; 2</LI><LI>Closed<br>now</LI></UL>"),
        "Info: · Track 1 & 2 · Closed now"
      );
    } finally {
      if (originalDOMParser === undefined) {
        delete globalThis.DOMParser;
      } else {
        globalThis.DOMParser = originalDOMParser;
      }
    }
  });
});

// =============================================================================
// Tests: processResults - HAFAS API compatibility
// =============================================================================

describe("DepartureFetcher.processResults - API compatibility", () => {
  it("should handle old API format (array response)", () => {
    const departures = [
      createDeparture({ tripId: "1" }),
      createDeparture({ tripId: "2" })
    ];

    const results = [{ status: "fulfilled", value: departures }];

    const { departures: processed } = DepartureFetcher.processResults(results, [null]);

    assert.strictEqual(processed.length, 2);
    assert.strictEqual(processed[0].tripId, "1");
    assert.strictEqual(processed[1].tripId, "2");
  });

  it("should handle new API format (object with .departures property)", () => {
    const departures = [
      createDeparture({ tripId: "1" }),
      createDeparture({ tripId: "2" })
    ];

    const results = [{ status: "fulfilled", value: { departures, realtimeDataUpdatedAt: 123456 } }];

    const { departures: processed } = DepartureFetcher.processResults(results, [null]);

    assert.strictEqual(processed.length, 2);
    assert.strictEqual(processed[0].tripId, "1");
    assert.strictEqual(processed[1].tripId, "2");
  });

  it("should handle empty departures array gracefully", () => {
    const results = [{ status: "fulfilled", value: { departures: [] } }];

    const { departures: processed, failures } = DepartureFetcher.processResults(results, [null]);

    assert.strictEqual(processed.length, 0);
    assert.strictEqual(failures.length, 0);
  });

  it("should handle undefined .departures property", () => {
    const results = [{ status: "fulfilled", value: {} }];

    const { departures: processed } = DepartureFetcher.processResults(results, [null]);

    assert.strictEqual(processed.length, 0);
  });

  it("should collect failures from rejected promises", () => {
    const error = "Network error";
    const results = [
      { status: "fulfilled", value: { departures: [createDeparture()] } },
      { status: "rejected", reason: error }
    ];

    const { departures: processed, failures } = DepartureFetcher.processResults(results, [null, "123"]);

    assert.strictEqual(processed.length, 1);
    assert.strictEqual(failures.length, 1);
    assert.strictEqual(failures[0].direction, "123");
    assert.strictEqual(failures[0].error, error);
  });
});

describe("DepartureFetcher.fetchDepartures - failed requests", () => {
  it("throws when every direction fails instead of returning an empty list", async () => {
    const fetcher = createFetcher();
    const requestError = Object.assign(new Error("Premature close"), {
      code: "ERR_STREAM_PREMATURE_CLOSE",
      attempts: 6
    });
    fetcher.fetchAllDirections = () => [{ status: "rejected", reason: requestError }];

    await assert.rejects(fetcher.fetchDepartures(), (error) => {
      assert.strictEqual(error.code, "ERR_STREAM_PREMATURE_CLOSE");
      assert.strictEqual(error.attempts, 6);
      assert.match(error.message, /All 1 direction\(s\) failed/u);
      return true;
    });
  });

  it("keeps successful departures when another direction fails", async () => {
    const fetcher = createFetcher({ directions: ["123", "456"], maxUnreachableDepartures: 0 });
    fetcher.fetchAllDirections = () => [
      { status: "fulfilled", value: [createDeparture({ tripId: "success" })] },
      { status: "rejected", reason: new Error("Premature close") }
    ];

    const departures = await fetcher.fetchDepartures();

    assert.strictEqual(departures.length, 1);
    assert.strictEqual(departures[0].tripId, "success");
  });
});

// =============================================================================
// Tests: sortDepartures - Null handling
// =============================================================================

describe("DepartureFetcher.sortDepartures - Null handling", () => {
  it("should sort departures with valid when times", () => {
    const now = Date.now();
    const departures = [
      createDeparture({ tripId: "2", when: new Date(now + 20 * 60000).toISOString() }),
      createDeparture({ tripId: "1", when: new Date(now + 10 * 60000).toISOString() }),
      createDeparture({ tripId: "3", when: new Date(now + 30 * 60000).toISOString() })
    ];

    const sorted = DepartureFetcher.sortDepartures(departures);

    assert.strictEqual(sorted[0].tripId, "1");
    assert.strictEqual(sorted[1].tripId, "2");
    assert.strictEqual(sorted[2].tripId, "3");
  });

  it("should fallback to plannedWhen when when is null", () => {
    const now = Date.now();
    const departures = [
      createDeparture({ tripId: "2", when: null, plannedWhen: new Date(now + 20 * 60000).toISOString() }),
      createDeparture({ tripId: "1", when: null, plannedWhen: new Date(now + 10 * 60000).toISOString() })
    ];

    const sorted = DepartureFetcher.sortDepartures(departures);

    assert.strictEqual(sorted[0].tripId, "1");
    assert.strictEqual(sorted[1].tripId, "2");
  });

  it("should handle mix of null and valid when times", () => {
    const now = Date.now();
    const departures = [
      createDeparture({ tripId: "3", when: new Date(now + 30 * 60000).toISOString() }),
      createDeparture({ tripId: "1", when: null, plannedWhen: new Date(now + 10 * 60000).toISOString() }),
      createDeparture({ tripId: "2", when: new Date(now + 20 * 60000).toISOString() })
    ];

    const sorted = DepartureFetcher.sortDepartures(departures);

    assert.strictEqual(sorted[0].tripId, "1");
    assert.strictEqual(sorted[1].tripId, "2");
    assert.strictEqual(sorted[2].tripId, "3");
  });

  it("should not mutate the original array", () => {
    const departures = [
      createDeparture({ tripId: "2" }),
      createDeparture({ tripId: "1" })
    ];
    const original = [...departures];

    DepartureFetcher.sortDepartures(departures);

    assert.strictEqual(departures[0].tripId, original[0].tripId);
    assert.strictEqual(departures[1].tripId, original[1].tripId);
  });
});

// =============================================================================
// Tests: removeDuplicates - Deduplication with null times
// =============================================================================

describe("DepartureFetcher.removeDuplicates", () => {
  it("should remove exact duplicates based on tripId, time, and stop", () => {
    const departure = createDeparture({ tripId: "123" });
    const departures = [
      departure,
      { ...departure }
    ];

    const unique = DepartureFetcher.removeDuplicates(departures);

    assert.strictEqual(unique.length, 1);
  });

  it("should handle null when times in deduplication", () => {
    const plannedTime = new Date().toISOString();
    const departures = [
      createDeparture({ tripId: "123", when: null, plannedWhen: plannedTime, stop: { id: "1" } }),
      createDeparture({ tripId: "123", when: null, plannedWhen: plannedTime, stop: { id: "1" } })
    ];

    const unique = DepartureFetcher.removeDuplicates(departures);

    assert.strictEqual(unique.length, 1);
  });

  it("should keep departures with different times", () => {
    const now = Date.now();
    const departures = [
      createDeparture({ tripId: "123", when: new Date(now + 10 * 60000).toISOString() }),
      createDeparture({ tripId: "123", when: new Date(now + 20 * 60000).toISOString() })
    ];

    const unique = DepartureFetcher.removeDuplicates(departures);

    assert.strictEqual(unique.length, 2);
  });

  it("should use line.id fallback when tripId is missing", () => {
    const time = new Date().toISOString();
    const departures = [
      createDeparture({ tripId: null, when: time, line: { id: "line-1", name: "Test" }, stop: { id: "1" } }),
      createDeparture({ tripId: null, when: time, line: { id: "line-1", name: "Test" }, stop: { id: "1" } })
    ];

    const unique = DepartureFetcher.removeDuplicates(departures);

    assert.strictEqual(unique.length, 1);
  });
});

// =============================================================================
// Tests: isReachable - Null handling
// =============================================================================

describe("DepartureFetcher.isReachable - Null handling", () => {
  it("should use when if available", () => {
    const fetcher = createFetcher({ timeToStation: 10 });
    const futureTime = new Date(Date.now() + 20 * 60000).toISOString();

    const departure = createDeparture({
      when: futureTime,
      plannedWhen: new Date(Date.now() + 15 * 60000).toISOString()
    });

    const isReachable = fetcher.isReachable(departure);

    assert.strictEqual(isReachable, true);
  });

  it("should fallback to plannedWhen when when is null", () => {
    const fetcher = createFetcher({ timeToStation: 10 });
    const plannedTime = new Date(Date.now() + 20 * 60000).toISOString();

    const departure = createDeparture({
      when: null,
      plannedWhen: plannedTime
    });

    const isReachable = fetcher.isReachable(departure);

    assert.strictEqual(isReachable, true);
  });

  it("should return false when both when and plannedWhen are null", () => {
    const fetcher = createFetcher({ timeToStation: 10 });

    const departure = createDeparture({
      when: null,
      plannedWhen: null
    });

    const isReachable = fetcher.isReachable(departure);

    assert.strictEqual(isReachable, false);
  });

  it("should return false when departure is not reachable in time", () => {
    const fetcher = createFetcher({ timeToStation: 10 });
    const soonTime = new Date(Date.now() + 5 * 60000).toISOString();

    const departure = createDeparture({
      when: soonTime,
      plannedWhen: soonTime
    });

    const isReachable = fetcher.isReachable(departure);

    assert.strictEqual(isReachable, false);
  });
});

// =============================================================================
// Tests: retry handling for transient fetch failures
// =============================================================================

describe("DepartureFetcher retry handling", () => {
  it("should retry transient errors and eventually succeed", async () => {
    const fetcher = createFetcher({ fetchRetries: 2 });
    let callCount = 0;

    fetcher.hafasClient = {
      departures: () => {
        callCount += 1;

        if (callCount === 1) {
          const error = new Error("fetch failed: premature close");
          error.code = "ERR_STREAM_PREMATURE_CLOSE";
          return Promise.reject(error);
        }

        return Promise.resolve({ departures: [createDeparture({ tripId: "retry-success" })] });
      }
    };

    const result = await fetcher.fetchDeparturesWithRetry({ duration: 60, when: new Date() }, null);

    assert.strictEqual(callCount, 2);
    assert.strictEqual(Array.isArray(result.departures), true);
    assert.strictEqual(result.departures[0].tripId, "retry-success");
  });

  it("should not retry non-retryable errors", async () => {
    const fetcher = createFetcher({ fetchRetries: 5 });
    let callCount = 0;

    fetcher.hafasClient = {
      departures: () => {
        callCount += 1;
        return Promise.reject(new Error("invalid station id"));
      }
    };

    await assert.rejects(
      fetcher.fetchDeparturesWithRetry({ duration: 60, when: new Date() }, "123"),
      /invalid station id/u
    );

    assert.strictEqual(callCount, 1);
  });

  it("should stop after configured max retries", async () => {
    const fetcher = createFetcher({ fetchRetries: 1 });
    let callCount = 0;

    fetcher.hafasClient = {
      departures: () => {
        callCount += 1;
        const error = new Error("network timed out");
        error.code = "ETIMEDOUT";
        return Promise.reject(error);
      }
    };

    await assert.rejects(
      fetcher.fetchDeparturesWithRetry({ duration: 60, when: new Date() }, "123"),
      /network timed out/u
    );

    assert.strictEqual(callCount, 2);
  });

  it("should surface a clear error for blocked DB responses without retrying", async () => {
    const fetcher = createFetcher({ fetchRetries: 5 });
    let callCount = 0;

    fetcher.hafasClient = {
      departures: () => {
        callCount += 1;
        const error = new Error("Unknown");
        error.code = "OPS_BLOCKED";
        error.response = { status: 452, body: { errorRefId: "0.12173317.1783842829.c03f42a" } };
        return Promise.reject(error);
      }
    };

    await assert.rejects(
      fetcher.fetchDeparturesWithRetry({ duration: 60, when: new Date() }, "123"),
      /DB departures endpoint is blocked \(OPS_BLOCKED \/ 452\)/u
    );

    assert.strictEqual(callCount, 1);
  });

  it("should clamp fetchRetries to valid range", () => {
    const defaultFetcher = createFetcher({ fetchRetries: undefined });
    const belowMinFetcher = createFetcher({ fetchRetries: -99 });
    const aboveMaxFetcher = createFetcher({ fetchRetries: 99 });
    const floatFetcher = createFetcher({ fetchRetries: 2.9 });

    assert.strictEqual(defaultFetcher.getFetchRetries(), 2);
    assert.strictEqual(belowMinFetcher.getFetchRetries(), 0);
    assert.strictEqual(aboveMaxFetcher.getFetchRetries(), 5);
    assert.strictEqual(floatFetcher.getFetchRetries(), 2);
  });
});

// =============================================================================
// Null direction handling tests
// =============================================================================

describe("PtTableBodyBuilder - Null warning remarks", async () => {
  const PtTableBodyBuilder = (await import("../core/PtTableBodyBuilder.mjs")).default;

  it("handles null summaries and text values with showWarningsOnce", () => {
    const originalDocument = globalThis.document;
    const originalDOMParser = globalThis.DOMParser;

    globalThis.document = {
      createElement: () => ({
        children: [],
        style: {},
        appendChild (child) {
          this.children.push(child);
        }
      })
    };
    globalThis.DOMParser = function DOMParser () {
      return {
        parseFromString: (html) => ({
          querySelectorAll: () => [],
          body: { textContent: html }
        })
      };
    };

    try {
      const builder = new PtTableBodyBuilder({
        tableHeaderOrder: ["time"],
        warningRemarksFilter: [],
        showWarningsOnce: true,
        warningRemarksScrollSpeed: 10
      });

      const firstRow = builder.getRemarksTableRow({
        remarks: [{
          type: "warning",
          summary: null,
          text: "Hohes Verkehrsaufkommen."
        }]
      });
      const firstMarquee = firstRow.children[0].children[0].children[0];
      assert.strictEqual(firstMarquee.textContent, "  ⚠️  Hohes Verkehrsaufkommen.");

      const secondRow = builder.getRemarksTableRow({
        remarks: [{
          type: "warning",
          summary: null,
          text: "Andere Verkehrsstörung."
        }]
      });
      const secondMarquee = secondRow.children[0].children[0].children[0];
      assert.strictEqual(secondMarquee.textContent, "  ⚠️  Andere Verkehrsstörung.");
    } finally {
      if (originalDocument === undefined) {
        delete globalThis.document;
      } else {
        globalThis.document = originalDocument;
      }
      if (originalDOMParser === undefined) {
        delete globalThis.DOMParser;
      } else {
        globalThis.DOMParser = originalDOMParser;
      }
    }
  });
});

describe("PtTableBodyBuilder - Null direction handling", async () => {
  // Dynamically import to avoid top-level issues
  const PtTableBodyBuilder = (await import("../core/PtTableBodyBuilder.mjs")).default;

  it("should handle null direction gracefully", () => {
    const config = {
      replaceInDirections: {},
      marqueeLongDirections: false,
      showAbsoluteTime: true
    };

    const builder = new PtTableBodyBuilder(config);
    const processed = builder.getProcessedDirection(null);

    assert.strictEqual(processed, "");
  });

  it("should handle undefined direction gracefully", () => {
    const config = {
      replaceInDirections: {},
      marqueeLongDirections: false,
      showAbsoluteTime: true
    };

    const builder = new PtTableBodyBuilder(config);
    const processed = builder.getProcessedDirection();

    assert.strictEqual(processed, "");
  });

  it("should process valid direction normally", () => {
    const config = {
      replaceInDirections: {},
      marqueeLongDirections: false,
      showAbsoluteTime: true
    };

    const builder = new PtTableBodyBuilder(config);
    const processed = builder.getProcessedDirection("Hauptbahnhof");

    assert.strictEqual(processed, "Hauptbahnhof");
  });
});

describe("PtTableBodyBuilder - Delay display", async () => {
  const PtTableBodyBuilder = (await import("../core/PtTableBodyBuilder.mjs")).default;

  function withDocument (callback) {
    const originalDocument = globalThis.document;
    globalThis.document = {
      createElement: () => ({
        children: [],
        appendChild (child) {
          this.children.push(child);
        }
      }),
      createTextNode: (text) => ({ textContent: text })
    };

    try {
      return callback();
    } finally {
      if (originalDocument === undefined) {
        delete globalThis.document;
      } else {
        globalThis.document = originalDocument;
      }
    }
  }

  function getDelaySpan (cell) {
    return cell.children.find((child) => child.className?.includes("mmm-pth-delay"));
  }

  it("shows a numeric delay in relative time mode", () => {
    withDocument(() => {
      const builder = new PtTableBodyBuilder({
        language: "en",
        showAbsoluteTime: false,
        showDelay: true
      });
      const when = Temporal.Now.instant().add({ minutes: 5 })
        .toString();

      assert.strictEqual(getDelaySpan(builder.getTimeCell(when, 300)).textContent, "+5");
    });
  });

  it("does not show the delay when showDelay is false in either time mode", () => {
    withDocument(() => {
      for (const showAbsoluteTime of [true, false]) {
        const builder = new PtTableBodyBuilder({
          language: "en",
          showAbsoluteTime,
          showDelay: false
        });
        const when = Temporal.Now.instant().add({ minutes: 5 })
          .toString();

        assert.strictEqual(getDelaySpan(builder.getTimeCell(when, 300)), undefined);
      }
    });
  });

  it("keeps the no-realtime placeholder in absolute mode", () => {
    withDocument(() => {
      const builder = new PtTableBodyBuilder({
        language: "en",
        showAbsoluteTime: true,
        showDelay: true,
        noRealtimeDelayString: "+?"
      });

      assert.strictEqual(getDelaySpan(builder.getTimeCell("2026-10-02T12:00:00Z")).textContent, "+?");
    });
  });
});

describe("PtDomBuilder.updateTimeDisplay", async () => {
  const PtDomBuilder = (await import("../core/PtDomBuilder.mjs")).default;
  const PtTableBodyBuilder = (await import("../core/PtTableBodyBuilder.mjs")).default;

  it("updates time cells without replacing unrelated warning content", () => {
    const originalDocument = globalThis.document;
    globalThis.document = {
      createElement: () => ({
        children: [],
        dataset: {},
        appendChild (child) {
          this.children.push(child);
        }
      }),
      createTextNode: (text) => ({ textContent: text })
    };

    try {
      const config = {
        language: "en",
        timeFormat: "24",
        showAbsoluteTime: false,
        toggleAbsoluteTimeInterval: 10,
        showDelay: true,
        noRealtimeDelayString: "+?",
        useColorForRealtimeInfo: false
      };
      const builder = new PtDomBuilder(config);
      const expectedBuilder = new PtTableBodyBuilder(config);
      const when = Temporal.Now.instant().add({ minutes: 5 })
        .toString();
      let replacement;
      const timeCell = {
        dataset: { departureIndex: "0" },
        classList: { contains: () => false },
        replaceWith (element) {
          replacement = element;
        }
      };
      const directionClasses = new Set(["mmm-pth-direction-cell"]);
      const directionCell = {
        dataset: { departureIndex: "0" },
        classList: {
          contains: (className) => directionClasses.has(className),
          toggle (className, force) {
            if (force) {
              directionClasses.add(className);
            } else {
              directionClasses.delete(className);
            }
          }
        }
      };
      const warningContent = { textContent: "long warning", animationState: "running" };
      const root = {
        children: [warningContent],
        querySelectorAll: (selector) => {
          assert.strictEqual(selector, "[data-departure-index]");
          return [timeCell, directionCell];
        }
      };

      builder.updateTimeDisplay(root, [{ when, plannedWhen: when, delay: 120 }]);

      assert.strictEqual(replacement.children[0].textContent, expectedBuilder.getDisplayDepartureTime(when, 120));
      assert.strictEqual(replacement.children[1].textContent, "+2");
      assert.ok(directionClasses.has("mmm-pth-text-left"));
      assert.strictEqual(root.children[0], warningContent);
      assert.strictEqual(warningContent.animationState, "running");
    } finally {
      if (originalDocument === undefined) {
        delete globalThis.document;
      } else {
        globalThis.document = originalDocument;
      }
    }
  });
});
