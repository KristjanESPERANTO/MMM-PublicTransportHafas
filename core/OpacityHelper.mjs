/**
 * Get the opacity of a reachable departure row. Rows fade out after the
 * configured fade point.
 * @param {number} index            Index among the reachable departures.
 * @param {number} departuresCount  Number of reachable departures.
 * @param {object} config           The module configuration.
 * @returns {number} opacity
 */
export function getRowOpacity (index, departuresCount, config) {
  if (!config.fadeReachableDepartures) {
    return 1;
  }

  const threshold = departuresCount * config.fadePointForReachableDepartures;
  let opacity = 1;
  const startOpacity = 0.8;
  const endOpacity = 0.2;
  const opacityDiff = (startOpacity - endOpacity) / (departuresCount - threshold);

  if (index > threshold) {
    const fadingIndex = index - threshold;
    const currentOpacity = fadingIndex * opacityDiff;
    opacity = startOpacity - currentOpacity;
  }

  return opacity;
}

/**
 * Get the opacity of an unreachable departure row.
 * @param {number} index    Index of the departure.
 * @param {number} count    Number of unreachable departures.
 * @param {object} config   The module configuration.
 * @returns {number} opacity
 */
export function getUnreachableRowOpacity (index, count, config) {
  if (!config.fadeUnreachableDepartures) {
    return 1;
  }

  const startOpacity = 0.3;
  const endOpacity = 0.6;
  const opacityDiff = (endOpacity - startOpacity) / count;

  if (index + 1 === count) {
    return endOpacity;
  }

  return startOpacity + opacityDiff * index;
}
