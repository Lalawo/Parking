/**
 * Location links. Sites and parking lots are located by a Google Maps link instead of typed coordinates; the
 * coordinates the portfolio map needs are read from the link when it carries them (a full link does, a short
 * maps.app.goo.gl link does not).
 */

/** Same rule as the API (`googleMapsUrl` of a parking lot, and of a master record). */
export const GOOGLE_MAPS_URL_PATTERN = /^https:\/\/(?:(?:www|maps)\.)?google\.com(?:\.vn)?\/|^https:\/\/maps\.app\.goo\.gl\/|^https:\/\/goo\.gl\/maps/;

export function isGoogleMapsUrl(value: string | null | undefined) {
  if (!value) return true;
  return value.length <= 2048 && GOOGLE_MAPS_URL_PATTERN.test(value.trim());
}

export type Coordinates = { latitude: number; longitude: number };

const valid = (latitude: number, longitude: number): Coordinates | null =>
  Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    && !(latitude === 0 && longitude === 0)
    ? { latitude, longitude } : null;

const PAIR = /(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/;

/** Coordinates written in a Google Maps link, or null (short links, place names). The pin (!3d…!4d…) wins over the view (@…). */
export function coordinatesFromGoogleMapsUrl(value: string | null | undefined): Coordinates | null {
  if (!value || !isGoogleMapsUrl(value)) return null;
  let text: string;
  try { text = decodeURIComponent(value.trim()); } catch { text = value.trim(); }
  const pin = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pin) return valid(Number(pin[1]), Number(pin[2]));
  try {
    const url = new URL(value.trim());
    for (const key of ["q", "query", "ll", "destination", "center"]) {
      const match = url.searchParams.get(key)?.match(new RegExp(`^\\s*${PAIR.source}\\s*$`));
      if (match) return valid(Number(match[1]), Number(match[2]));
    }
  } catch { /* not a URL */ }
  const place = text.match(new RegExp(`/(?:place|search|dir)/${PAIR.source}`));
  if (place) return valid(Number(place[1]), Number(place[2]));
  const view = text.match(new RegExp(`@${PAIR.source}`));
  if (view) return valid(Number(view[1]), Number(view[2]));
  return null;
}

export const googleMapsUrlFor = (latitude: number, longitude: number) => `https://www.google.com/maps?q=${latitude},${longitude}`;

/** A Google Maps search for an address, to find the place and copy its share link. */
export const googleMapsSearchUrl = (query: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
