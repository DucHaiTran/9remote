// Which offer an ICE candidate belongs to: candidates and offers can overlap when a client
// rebuilds its peer, and one offer's candidate must never reach another offer's peer.

const SDP_UFRAG = /^a=ice-ufrag:(\S+)/m;
const CANDIDATE_UFRAG = /\sufrag (\S+)/;
// Bounds what a client can park here without ever sending the offer.
const MAX_HELD_CANDIDATES = 64;

export const offerUfrag = (sdp) => SDP_UFRAG.exec(sdp || "")?.[1] || null;
const itemUfrag = (item) => item.ufrag || CANDIDATE_UFRAG.exec(item.candidate || "")?.[1] || null;

/** Candidates waiting for their offer to be applied. */
export function createCandidateQueue() {
  let held = [];
  return {
    hold(item) {
      // An end-of-candidates mark that names no offer cannot be matched later.
      if (!item.candidate && !item.ufrag) return;
      held.push(item);
      if (held.length > MAX_HELD_CANDIDATES) held.shift();
    },
    /** Take what belongs to this offer; candidates of an offer still on its way stay held. */
    take(ufrag) {
      const mine = held.filter((c) => fits(c, ufrag));
      held = held.filter((c) => !fits(c, ufrag));
      return mine;
    },
    get size() { return held.length; }
  };
}

/** A candidate that names no ufrag (some browsers omit it) can only be taken at its word. */
export function fits(item, ufrag) {
  const own = itemUfrag(item);
  return !own || !ufrag || own === ufrag;
}
