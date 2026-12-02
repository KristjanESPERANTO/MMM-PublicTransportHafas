/* global Module Log config */

/*
 * UserPresence Management (PIR sensor)
 * (The variable UserPresence must currently still be declared with var, as several modules use this
 * variable. If someone wants to change this, they would have to adapt the other modules as well.)
 */
// eslint-disable-next-line no-var
var UserPresence = true; // true by default, so no impact for user without a PIR sensor

Module.register("MMM-PublicTransportHafas", {
  requiresVersion: "2.37.0",
  defaults: {
    // Module misc
    name: "MMM-PublicTransportHafas",
    hafasProfile: "db",                 // Which profile should be used?
    hidden: false,
    updatesEvery: 120,                  // How often should the table be updated in s?
    timeFormat: config.timeFormat,      // Since we don't use moment.js, we need to handle the time format ourselves. This is the default time format of the mirror.
    language: config.language,          // Use MagicMirror's language setting for date/time formatting

    // Header
    headerPrefix: "",
    headerAppendix: "",

    // Display last update time
    displayLastUpdate: true,            // Add line after the tasks with the last server update time
    displayLastUpdateOptions: {         // Intl.DateTimeFormat options for last update display
      weekday: "short",                 // e.g., "Mon" or "Mo"
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    },

    // Error handling
    discardSocketErrorThreshold: 3,     // How many consecutive socket errors should be tolerated before showing an error message? (0 = show errors immediately)

    // Departures options
    direction: "",                      // Deprecated. Will be used if directions is empty.
    directions: [],                     // Show only departures heading to this station. (A station ID.)
    ignoredLines: [],                   // Which lines should be ignored? (comma-separated list of line names)
    ignoreRelatedStations: false,       // For some stations there are related stations. By default, their departures are also displayed.
    excludedTransportationTypes: [],    // Which transportation types should not be shown on the mirror? (comma-separated list of types) possible values: "tram", "bus", "suburban", "subway", "regional" and "national"
    excludeDirections: [],              // List of destination names to omit from the display.
    platformsToShow: [],                // Show only departures from specific platforms (e.g., ["A", "B"]). Empty array = show all platforms.
    timeToStation: 10,                  // How long do you need to walk to the Station? (in minutes)
    timeInFuture: 40,                   // Show departures for the next *timeInFuture* minutes.
    fetchRetries: 2,                    // Number of retries for transient fetch errors (0-5).

    // Look and Feel
    marqueeLongDirections: true,        // Use Marquee effect for long station names?
    replaceInDirections: {},            // key-value pairs which are used to replace `key` by `value` in the displayed directions
    showColoredLineSymbols: true,       // Want colored line symbols?
    useColorForRealtimeInfo: true,      // Want colored real time information (timeToStation, early)?
    showAbsoluteTime: true,             // How should the departure time be displayed? "15:10" (absolute) or "in 5 minutes" (relative)
    showDelay: true,                    // Show the delay next to absolute and relative departure times?
    toggleAbsoluteTimeInterval: 0,      // Automatically switch between absolute and relative time every n seconds (0 = disabled)
    noRealtimeDelayString: "+?",        // Only relevant if 'showAbsoluteTime: true'. The string that is displayed as delay if no real-time departure time data is available.
    showRelativeTimeOnlyUnder: 10 * 60 * 1000,  // Display the time only relatively if the departure takes place in less than 10 minutes (600000 milliseconds). The value is only relevant if showAbsoluteTime: false.
    showTableHeaders: true,             // Show table headers?
    showTableHeadersAsSymbols: true,    // Table Headers as symbols or written?
    showWarningRemarks: true,           // Show warning remarks?
    warningRemarksFilter: [],           // list of strings (case-insensitive) to filter remarks
    warningRemarksScrollSpeed: 10,      // Scroll speed of warning remarks in characters per second
    showWarningsOnce: false,            // Hide same warning in next departure?
    tableHeaderOrder: ["time", "line", "direction", "platform"], // In which order should the table headers appear?
    maxUnreachableDepartures: 0,        // How many unreachable departures should be shown?
    maxReachableDepartures: 7,          // How many reachable departures should be shown?
    fadeUnreachableDepartures: true,
    fadeReachableDepartures: true,
    fadePointForReachableDepartures: 0.25,
    customLineStyles: "",               // Prefix for the name of the custom css file. ex: Leipzig-lines.css (case sensitive)
    showOnlyLineNumbers: false,         // Display only the line number instead of the complete name, i. e. "11" instead of "STR 11"
    animationSpeed: 1_500               // Refresh animation speed in milliseconds
  },

  async start () {
    Log.info(`Starting module: ${this.name} with identifier: ${this.identifier}`);

    this.ModulePublicTransportHafasHidden = false; // By default we display the module (if no carousel or other module)
    this.updatesIntervalID = 0; // To stop and start auto update for each module instance
    this.lastUpdate = 0; // Timestamp of the last module update. set at 0 at start-up

    this.departures = [];
    this.initialized = false;
    this.error = {};
    this.errorCount = 0;
    this.toggleAbsoluteTimeIntervalID = 0;

    await this.sanitizeConfig();

    // Load DOM builder ESM module
    const { default: PtDomBuilder } = await import("./core/PtDomBuilder.mjs");
    const { formatTime, formatDateTime, fromUnixSeconds } = await import("./core/TemporalHelper.mjs");
    this.TemporalHelper = { formatTime, formatDateTime, fromUnixSeconds };
    this.domBuilder = new PtDomBuilder(this.config);

    if (!this.config.stationID) {
      this.error.message = this.translate("NO_STATION_ID_SET");
      return;
    }

    // Determine directions (in case old keyword is used)
    let directions = [];
    if (this.config.directions && this.config.directions.length > 0) {
      directions = this.config.directions;
    } else if (this.config.direction) {
      directions = [this.config.direction];
    }

    const fetcherOptions = {
      identifier: this.identifier,
      hafasProfile: this.config.hafasProfile,
      stationID: this.config.stationID,
      timeToStation: this.config.timeToStation,
      timeInFuture: this.config.timeInFuture,
      directions,
      ignoredLines: this.config.ignoredLines,
      ignoreRelatedStations: this.config.ignoreRelatedStations,
      excludedTransportationTypes: this.config.excludedTransportationTypes,
      excludeDirections: this.config.excludeDirections,
      platformsToShow: this.config.platformsToShow,
      maxReachableDepartures: this.config.maxReachableDepartures,
      maxUnreachableDepartures: this.config.maxUnreachableDepartures,
      fetchRetries: this.config.fetchRetries
    };

    this.sendSocketNotification("CREATE_FETCHER", fetcherOptions);
    this.startTimeDisplayToggle();

    // Fallback: If no FETCHER_INITIALIZED is received within 30 seconds, start fetching anyway
    // This handles cases where the socket notification is lost or delayed
    // Increased timeout to allow time for HAFAS client initialization
    setTimeout(() => {
      if (!this.initialized) {
        Log.warn("[MMM-PublicTransportHafas] FETCHER_INITIALIZED not received after 30s, starting fetch loop anyway.");
        this.initialized = true;
        this.startFetchingLoop(this.config.updatesEvery);
        // Force DOM update to trigger the fetch result display
        this.updateDom(this.config.animationSpeed);
      }
    }, 30_000);

    // Temporal uses Intl for locale-specific formatting (no separate config needed)
  },

  suspend () {
    // Core function called when the module is hidden
    this.ModulePublicTransportHafasHidden = true; // Module hidden
    Log.debug(`[MMM-PublicTransportHafas] Function suspend - Module is hidden ${this.config.stationName}`);
    this.gestionUpdateIntervalHafas(); // Call the function which manages all the cases
  },

  resume () {
    // Core function called when the module is displayed
    this.ModulePublicTransportHafasHidden = false;
    Log.debug(`[MMM-PublicTransportHafas] Function working - Module is displayed ${this.config.stationName}`);
    this.gestionUpdateIntervalHafas();
  },

  notificationReceived (notification, payload) {
    if (notification === "USER_PRESENCE") {
      // Notification sent by the MMM-PIR-Sensor module. See its doc.
      Log.debug(`[MMM-PublicTransportHafas] NotificationReceived USER_PRESENCE = ${payload}`);
      UserPresence = payload;
      this.gestionUpdateIntervalHafas();
    }
  },

  gestionUpdateIntervalHafas () {
    if (
      UserPresence === true && this.ModulePublicTransportHafasHidden === false
    ) {
      // Make sure to have a user present in front of the screen (PIR sensor) and that the module is displayed
      Log.debug(`[MMM-PublicTransportHafas] ${this.config.stationName} is displayed and user present! Update it`);

      // Update now and start again the update timer
      this.startFetchingLoop(this.config.updatesEvery);
      this.startTimeDisplayToggle();
    } else {
      // (UserPresence = false OU ModulePublicTransportHafasHidden = true)
      Log.debug(`[MMM-PublicTransportHafas] No one is watching: Stop the update! ${this.config.stationName}`);
      clearInterval(this.updatesIntervalID); // Stop the current update interval
      this.updatesIntervalID = 0; // Reset the variable
      clearInterval(this.toggleAbsoluteTimeIntervalID); // Stop the time display toggle
      this.toggleAbsoluteTimeIntervalID = 0; // Reset the variable
    }
  },

  getDom () {
    const errorDom = this.getErrorDom();
    if (errorDom) {
      this.domRoot = errorDom;
      return errorDom;
    }

    this.logWarningsIfNeeded();

    if (!this.initialized) {
      this.domRoot = this.domBuilder.getSimpleDom(this.translate("LOADING"));
      return this.domRoot;
    }

    const headings = {
      time: this.translate("PTH_DEPARTURE_TIME"),
      line: this.translate("PTH_LINE"),
      direction: this.translate("PTH_TO"),
      platform: this.translate("PTH_PLATFORM")
    };

    const wrapper = this.domBuilder.getDom(
      this.departures,
      headings,
      this.translate("PTH_NO_DEPARTURES")
    );
    this.domRoot = wrapper;

    if (this.config.displayLastUpdate) {
      wrapper.appendChild(this.getUpdateInfoElement());
    }

    return wrapper;
  },

  getErrorDom () {
    if (!this.hasErrors() || this.departures.length > 0 && this.errorCount <= this.config.discardSocketErrorThreshold) {
      return null;
    }

    Log.error("[MMM-PublicTransportHafas]", this.error);

    const errorMessage = this.getErrorMessage();
    Log.error("[MMM-PublicTransportHafas]", errorMessage.replace(/<br>/gu, " "));

    const escapedErrorMessage = errorMessage.replace(/[&<>"']/gu, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;"
    })[character]);

    return this.domBuilder.getSimpleDom(`${this.translate("ERROR_UNAVAILABLE")}<br><br><small>⚠️ ${escapedErrorMessage}</small>`);
  },

  getErrorMessage () {
    const errorCode = this.error.code === "ALL_DIRECTIONS_FAILED" && this.error.cause?.code
      ? this.error.cause.code
      : this.error.code;

    switch (errorCode) {
      case "ENOTFOUND":
        return this.translate("ERROR_ENOTFOUND");
      case "EAI_AGAIN":
        return this.translate("ERROR_EAI_AGAIN");
      case "ETIMEDOUT":
      case "ECONNREFUSED":
      case "ECONNRESET":
        return this.translate("ERROR_CONNECTION");
      case "ERR_STREAM_PREMATURE_CLOSE":
        return this.translate("ERROR_PREMATURE_CLOSE");
      case "OPS_BLOCKED":
        return this.translate("ERROR_OPS_BLOCKED");
      case "ALL_DIRECTIONS_FAILED":
        return this.translate("ERROR_ALL_DIRECTIONS_FAILED");
      case "NOT_FOUNDS":
        return this.translate("NOT_FOUND");
      default:
        return this.error.hafasMessage || this.error.code || this.error.message;
    }
  },

  logWarningsIfNeeded () {
    if (this.hasErrors() && this.errorCount > 0 && this.errorCount <= this.config.discardSocketErrorThreshold) {
      Log.warn(`[MMM-PublicTransportHafas] Socket error ${this.errorCount}/${this.config.discardSocketErrorThreshold}:`, this.error);
    }
  },

  getUpdateInfoElement () {
    const updateInfo = document.createElement("div");
    updateInfo.className = "xsmall light align-left";

    const updateText = this.errorCount > 0 && this.errorCount <= this.config.discardSocketErrorThreshold
      ? `Update (socket issues: ${this.errorCount})`
      : "Update";

    updateInfo.textContent = this.lastUpdate > 0
      ? `${updateText}: ${this.getFormattedUpdateTime()}`
      : `${updateText}: ${this.translate("PTH_NO_UPDATES_YET")}`;

    return updateInfo;
  },

  getFormattedUpdateTime () {
    const updateTime = this.TemporalHelper.fromUnixSeconds(this.lastUpdate);
    return this.TemporalHelper.formatDateTime(
      updateTime,
      this.config.language,
      this.config.displayLastUpdateOptions
    );
  },

  getStyles () {
    const styles = [this.file("css/styles.css"), "font-awesome.css"];

    if (this.config.customLineStyles !== "") {
      const customStyle = `css/${this.config.customLineStyles}-lines.css`;
      styles.push(this.file(customStyle));
    }

    return styles;
  },

  getTranslations () {
    return {
      en: "translations/en.json",
      de: "translations/de.json"
    };
  },

  socketNotificationReceived (notification, payload) {
    if (this.isForThisStation(payload)) {
      switch (notification) {
        case "FETCHER_INITIALIZED":
          this.initialized = true;
          this.startFetchingLoop(this.config.updatesEvery);

          break;

        case "DEPARTURES_FETCHED":
          if (this.config.displayLastUpdate) {
            this.lastUpdate = Date.now() / 1_000; // Save the timestamp of the last update to be able to display it
          }

          Log.log(`[MMM-PublicTransportHafas] Update OK, station: ${this.config.stationName} at: ${new Date().toLocaleTimeString()}`);

          // Reset error object and error count on successful fetch
          this.error = {};
          this.errorCount = 0;
          this.departures = payload.departures;
          this.updateDom(this.config.animationSpeed);
          this.sendNotification("TRANSPORT_HAFAS", payload.departures);
          break;

        case "FETCH_ERROR":
          this.error = payload.error;
          this.errorCount += 1;

          // Only clear departures if error threshold is exceeded
          if (this.errorCount > this.config.discardSocketErrorThreshold) {
            this.departures = [];
          }

          // Always update DOM (either to show error or socket issue count)
          this.updateDom(this.config.animationSpeed);
          break;
      }
    }
  },

  isForThisStation (payload) {
    return payload.identifier === this.identifier;
  },

  async sanitizeConfig () {
    // Dynamic import to load ESM module in browser
    const { sanitizeConfig } = await import("./core/ConfigValidator.mjs");
    this.config = sanitizeConfig(this.config, this.defaults);
  },

  startTimeDisplayToggle () {
    if (this.config.toggleAbsoluteTimeInterval > 0 && this.toggleAbsoluteTimeIntervalID === 0) {
      this.toggleAbsoluteTimeIntervalID = setInterval(() => {
        this.config.showAbsoluteTime = !this.config.showAbsoluteTime;
        this.domBuilder.updateTimeDisplay(this.domRoot, this.departures);
      }, this.config.toggleAbsoluteTimeInterval * 1_000);
    }
  },

  startFetchingLoop (interval) {
    // Start immediately ...
    this.sendSocketNotification("FETCH_DEPARTURES", this.identifier);

    // ... and then repeat in the given interval

    if (this.updatesIntervalID === 0) {
      // If this instance as no auto update defined, then we create one. Otherwise : nothing.

      this.updatesIntervalID = setInterval(() => {
        this.sendSocketNotification("FETCH_DEPARTURES", this.identifier);
      }, interval * 1_000);
    }
  },

  hasErrors () {
    return Object.keys(this.error).length > 0;
  }
});
