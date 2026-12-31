/** Remove "lat,lon" pairs from text before logging it (NWS URLs contain them). */
export const redactCoords = (text) => String(text).replace(/-?\d+(?:\.\d+)?(?:,|%2C)\s*-?\d+\.\d+/gi, '<point>');
