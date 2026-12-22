// Where the reader was in each chat's message list, for a list that is taken down and drawn again.
const PLACES_MAX = 32;
const places = new Map();

export const savedPlace = (sessionId) => places.get(sessionId) || null;

export function savePlace(sessionId, place) {
  places.delete(sessionId);
  places.set(sessionId, place);
  if (places.size > PLACES_MAX) places.delete(places.keys().next().value);
}

/** The first turn still on screen and how far its top sits from the list's top. */
export function readPlace(el) {
  const top = el.getBoundingClientRect().top;
  for (const node of el.querySelectorAll("[data-turn-key]")) {
    const box = node.getBoundingClientRect();
    if (box.bottom > top) return { turnKey: node.dataset.turnKey, offset: box.top - top };
  }
  return { turnKey: null, offset: 0 };
}

/** Scroll offset that puts the saved turn back where it was; null when it is no longer drawn. */
export function placeScrollTop(el, place) {
  const node = place?.turnKey ? el.querySelector(`[data-turn-key="${CSS.escape(place.turnKey)}"]`) : null;
  if (!node) return null;
  return el.scrollTop + node.getBoundingClientRect().top - el.getBoundingClientRect().top - place.offset;
}
