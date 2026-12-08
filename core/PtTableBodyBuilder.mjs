import * as TemporalHelper from "./TemporalHelper.mjs";
import { getLineCssClass, getLineId } from "./LineHelper.mjs";
import { getRowOpacity, getUnreachableRowOpacity } from "./OpacityHelper.mjs";
import { formatRemarkText } from "./RemarkHelper.mjs";

/**
 * Builds the table body for departure display.
 * Uses Temporal API for modern date/time handling.
 */
export default class PtTableBodyBuilder {
  /**
   * @param {object} config - Module configuration
   */
  constructor (config) {
    this.config = config;
    this.remarksCollector = []; // the array with warnings that are already displayed
  }

  getDeparturesTableBody (departures, noDepartureMessage) {
    const tBody = document.createElement("tbody");
    tBody.className = "light";

    if (departures.length === 0) {
      const row = this.getDeparturesTableNoDeparturesRow(noDepartureMessage);
      tBody.appendChild(row);

      return tBody;
    }

    const reachableCount = departures.length;
    const unreachableCount = departures.filter((departure) => !departure.isReachable).length;

    for (const [index, departure] of departures.entries()) {
      const row = this.getDeparturesTableRow(
        departure,
        index,
        reachableCount,
        unreachableCount
      );

      tBody.appendChild(row);

      if (this.config.showWarningRemarks) {
        // Next line is for testing if there are no warning remarks - uncomment it to append to every departure a warning remark
        // This is a list of dictionaries. There is also a "hint" type but that does not contain a summary.
        // departure.remarks.push({id: "326169", type: "warning", summary: "Meldung für Linie 8", text: "Es kommt zu betriebsbedingten Fahrtausfällen. \nDie entfallenden Fahrten sind in der App MOOVME sowie unter www.havag.com/fahrtenplaner gekennzeichnet.", icon: {type: "HIM3", title: null}, priority: 50, products: {nationalExpress: true, national: true, regional: true, suburban: true, tram: true, bus: true, tourismTrain: true}, company: "HAVAG - Hallesche Verkehrs-AG", categories: [3], validFrom: "2021-12-03T09:17:00+01:00", validUntil: "2022-12-31T23:59:00+01:00", modified: "2021-12-03T09:17:46+01:00"});
        const remarksRow = this.getRemarksTableRow(departure);
        if (remarksRow.textContent !== "") {
          tBody.appendChild(remarksRow);
        }
      }

      const nextDeparture = departures[index + 1];
      this.insertRulerIfNecessary(
        tBody,
        departure,
        nextDeparture,
        noDepartureMessage
      );
    }

    return tBody;
  }

  insertRulerIfNecessary (tBody, departure, nextDeparture, noDepartureMessage) {
    if (nextDeparture && !departure.isReachable && nextDeparture.isReachable) {
      tBody.appendChild(this.getRulerRow());
    }

    if (!departure.isReachable && !nextDeparture) {
      tBody.appendChild(this.getRulerRow());
      tBody.appendChild(this.getDeparturesTableNoDeparturesRow(noDepartureMessage));
    }
  }

  getTableCell (content, cssClass = "") {
    this.cell = document.createElement("td");
    this.cell.className = cssClass;

    if (typeof content === "string") {
      this.cell.textContent = content;
    } else {
      this.cell.appendChild(content);
    }

    return this.cell;
  }

  getDeparturesTableNoDeparturesRow (noDepartureMessage) {
    this.row = document.createElement("tr");
    this.row.className = "dimmed";

    const cell = document.createElement("td");
    cell.colSpan = 3;
    cell.textContent = noDepartureMessage;

    this.row.appendChild(cell);

    return this.row;
  }

  isAlreadyShown (parts) {
    const knownTexts = [...this.config.warningRemarksFilter, ...this.remarksCollector];

    return parts.some((part) => knownTexts.some((known) => part.includes(known)));
  }

  /**
   * Returns display texts of warnings not shown yet. Order matters: with
   * showWarningsOnce an earlier warning can hide a later one in the same departure.
   */
  getNewWarningTexts (departure) {
    const texts = [];

    // KVB warnings may have a null summary, so only non-empty strings are kept.
    const warnings = departure.remarks
      .filter((remark) => remark.type === "warning")
      .map((remark) => [remark.summary, remark.text].filter((part) => typeof part === "string" && part !== ""));

    for (const parts of warnings) {
      if (!this.isAlreadyShown(parts)) {
        const text = parts
          .map(formatRemarkText)
          .filter(Boolean)
          .join(": ");

        if (text !== "") {
          texts.push(text);
        }

        if (this.config.showWarningsOnce === true) {
          this.remarksCollector.push(...parts);
        }
      }
    }

    return texts;
  }

  getRemarksTableRow (departure) {
    const row = document.createElement("tr");
    row.className = "";

    const cell = document.createElement("td");
    cell.colSpan = this.config.tableHeaderOrder.length;

    const cellContainer = document.createElement("div");
    cellContainer.className = "mmm-pth-warning-remarks";

    const marquee = document.createElement("span");
    marquee.textContent = this.getNewWarningTexts(departure)
      .map((text) => `  ⚠️  ${text}`)
      .join("");

    if (marquee.textContent !== "") {
      const warningText = marquee.textContent.trim();
      cellContainer.title = warningText;

      // Calculate scroll duration based on text length for constant scroll speed
      const scrollDuration = Math.max(3, warningText.length / this.config.warningRemarksScrollSpeed);
      marquee.style.animationDuration = `${scrollDuration}s`;
    }

    cellContainer.appendChild(marquee);
    cell.appendChild(cellContainer);
    row.appendChild(cell);

    return row;
  }

  getDeparturesTableRow (departure, index, departuresCount, unreachableCount) {
    const row = document.createElement("tr");
    row.className = "bright";

    if (departure.isReachable) {
      row.style.opacity = getRowOpacity(
        index - unreachableCount,
        departuresCount,
        this.config
      );
    } else {
      row.style.opacity = getUnreachableRowOpacity(
        index,
        unreachableCount,
        this.config
      );
    }

    for (const key of this.config.tableHeaderOrder) {
      const cell = this.getCell(key, departure);
      if (key === "time" || key === "direction") {
        cell.dataset.departureIndex = index;
      }
      row.appendChild(cell);
    }

    return row;
  }

  getCell (key, departure) {
    let cell;

    switch (key) {
      case "time": {
        // Use when if available, otherwise fall back to plannedWhen
        this.time = departure.when ?? departure.plannedWhen;

        // Get time cell
        cell = this.getTimeCell(this.time, departure.delay);

        // Add class if canceled
        if (departure.canceled === true) {
          cell.className += " mmm-pth-canceled";
        }

        break;
      }

      case "line": {
        cell = this.getLineCell(departure.line.name);
        break;
      }

      case "direction": {
        cell = this.getDirectionCell(departure.direction);
        break;
      }

      case "platform": {
        const platform = departure.platform ?? departure.plannedPlatform ?? "";
        cell = this.getPlatformCell(platform);
        break;
      }
    }

    return cell;
  }

  getTimeCell (when, delay) {
    const time = this.getDisplayDepartureTime(when, delay);
    const cell = document.createElement("td");

    if (TemporalHelper.isValidTemporal(when)) {
      cell.className = "mmm-pth-time-cell";
      cell.appendChild(document.createTextNode(time));

      if (this.config.showDelay && (this.config.showAbsoluteTime || typeof delay === "number")) {
        cell.appendChild(this.getDelaySpan(delay));
      }
    } else {
      cell.className = "pthTimeCanceled";
      cell.appendChild(document.createTextNode("Fällt aus"));
    }

    return cell;
  }

  getDelaySpan (delay) {
    const delaySpan = document.createElement("span");
    delaySpan.textContent = this.getDelay(delay);

    let cssClass = "dimmed";

    if (this.config.useColorForRealtimeInfo && typeof delay === "number") {
      cssClass = delay > 0
        ? "mmm-pth-has-delay"
        : "mmm-pth-to-early";
    }

    delaySpan.className = `mmm-pth-delay ${cssClass}`;

    return delaySpan;
  }

  getDelay (delay) {
    this.delayString = this.config.noRealtimeDelayString;
    if (typeof delay === "number") {
      // convert seconds to minutes
      this.delayString = delay / 60;
      // round to one digit after comma
      this.delayString = Math.round(this.delayString * 10) / 10;
      // add "+" or "-" sign
      const sign = delay < 0
        ? "-"
        : "+";
      this.delayString = sign + this.delayString;
    }

    return this.delayString;
  }

  getDisplayDepartureTime (when, delay) {
    const instant = Temporal.Instant.from(when);
    const now = Temporal.Now.instant();

    if (this.config.showAbsoluteTime) {
      // Subtract delay to show scheduled time
      const adjustedInstant = instant.subtract(Temporal.Duration.from({ seconds: delay ?? 0 }));
      return TemporalHelper.formatTime(adjustedInstant, this.config.language ?? "en", this.config.timeFormat);
    }

    // When toggling is active, always show relative time (skip the showRelativeTimeOnlyUnder threshold)
    if (!this.config.toggleAbsoluteTimeInterval) {
      const diffMs = instant.epochMilliseconds - now.epochMilliseconds;

      if (diffMs > this.config.showRelativeTimeOnlyUnder) {
        return TemporalHelper.formatTime(instant, this.config.language ?? "en", this.config.timeFormat);
      }
    }

    return TemporalHelper.formatRelativeTime(instant, this.config.language ?? "en");
  }

  getLineCell (lineName) {
    let line;

    if (this.config.showOnlyLineNumbers) {
      line = getLineId(lineName);
    } else {
      line = lineName;
    }

    const lineDiv = document.createElement("div");
    lineDiv.textContent = line;
    lineDiv.className = `${getLineCssClass(lineName, this.config)} mmm-pth-text-center`;

    return this.getTableCell(lineDiv);
  }

  getDirectionCell (direction) {
    const truncatePosition = 26;
    let content = this.getProcessedDirection(direction ?? "");
    let className = "mmm-pth-direction-cell";

    if (
      this.config.marqueeLongDirections && content.length > truncatePosition
    ) {
      content = document.createElement("span");
      content.textContent = this.getProcessedDirection(direction ?? "");
      className += " mmm-pth-marquee";
    }

    if (!this.config.showAbsoluteTime) {
      className += " mmm-pth-text-left";
    }

    return this.getTableCell(content, className);
  }

  getProcessedDirection (direction) {
    const replacements = this.config.replaceInDirections;
    let processed = direction ?? "";

    for (const key of Object.keys(replacements)) {
      processed = processed.replaceAll(key, replacements[key]);
    }

    return processed;
  }

  getPlatformCell (platform) {
    const className = "mmm-pth-platform-cell mmm-pth-text-center";
    return this.getTableCell(platform, className);
  }

  getRulerRow () {
    this.row = document.createElement("tr");
    this.cell = document.createElement("td");

    this.cell.colSpan = 3;
    this.cell.className = "mmm-pth-ruler-cell";
    this.row.appendChild(this.cell);

    return this.row;
  }
}
