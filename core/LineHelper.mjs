/**
 * Get the line id (the line number without product name) of a line name
 * @param {string} lineName    The line name as it was delivered by the HAFAS API.
 * @returns {string} lineId    The line id ('6', '50', ...).
 */
export function getLineId (lineName) {
  if (lineName.search(" ") === -1) {
    const lineNameWithoutSpaces = lineName.replaceAll(/\s/gu, "");
    const firstNumberPosition = lineNameWithoutSpaces.search(/\d/u);

    if (firstNumberPosition > 0) {
      return lineNameWithoutSpaces.slice(firstNumberPosition);
    }

    return lineNameWithoutSpaces;
  }

  const [, lineId] = lineName.split(" ");
  return lineId;
}

/**
 * Get product of a line name
 *
 * Some HAFAS interfaces output line names with a space after the product name and
 * some do not. As an example: `RB50` <->` RB 50`.
 * This function returns the product name. In the two examples already mentioned
 * (`RB50` and` RB 50`) the string `RB` would be returned. If there is no product name
 * (if the line name starts with a digit), `undefined` is returned.
 * @param {string} lineName    The line name as it was delivered by the HAFAS API.
 * @returns {string} product     The product ('RB', 'S', 'U', ...).
 */
export function getProduct (lineName) {
  if (lineName.search(" ") === -1) {
    const lineNameWithoutSpaces = lineName.replaceAll(/\s/gu, "");
    const firstNumberPosition = lineNameWithoutSpaces.search(/\d/u);

    if (firstNumberPosition > 0) {
      return lineNameWithoutSpaces.slice(0, firstNumberPosition);
    }

    return lineNameWithoutSpaces;
  }

  const [product] = lineName.split(" ");
  return product;
}

/**
 * Get css class names
 *
 * Class names are returned depending on the line name. This enables CSS styles
 * to be defined on the basis of various properties.
 * @param {string} lineName     The linename as it was delivered by the HAFAS API.
 * @param {object} config       The module configuration.
 * @returns {string} classNames   Series of class names
 */
export function getColoredCssClass (lineName, config) {
  let classNames = "mmm-pth-sign";
  const product = getProduct(lineName);
  const DBProducts = ["IC", "ICE", "RE", "RB", "S"];
  const ignoreShowOnlyLineNumbers = ["IC", "ICE", "RE", "RB", "S", "U"];

  if (DBProducts.includes(product)) {
    classNames += " mmm-pth-db-standard";
  }

  if (ignoreShowOnlyLineNumbers.includes(product) && config.showOnlyLineNumbers) {
    classNames += ` mmm-pth-${product.toLowerCase()}-with-product-name`;
  }

  classNames += ` ${product.toLowerCase()}`;
  classNames += ` ${lineName.replaceAll(/\s/gu, "").toLowerCase()}`;

  return classNames;
}

/**
 * Get css class names for the line sign cell
 * @param {string} lineName     The linename as it was delivered by the HAFAS API.
 * @param {object} config       The module configuration.
 * @returns {string} classNames   Series of class names
 */
export function getLineCssClass (lineName, config) {
  if (config.showColoredLineSymbols) {
    return getColoredCssClass(lineName, config);
  }

  return "mmm-pth-sign mmm-pth-bwl-line-sign";
}
