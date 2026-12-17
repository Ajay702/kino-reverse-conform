// Joint segmentation and alignment. Each state is one alignment hypothesis
// (clip, speed, offset, crop); state -1 means "not in the library". The best
// path maximises the summed per-frame match score minus a penalty per cut, so
// cut points fall out of where the alignment changes, not out of a shot detector.

/**
 * @param em   emissions, row-major [state][t]; NaN = state not valid at t
 * @param unmatched score of the unmatched state at each t
 * @param penalty cost of switching state
 * @returns label per frame (-1 = unmatched)
 */
export function viterbi(em: Float32Array[], unmatched: Float32Array, penalty: number): Int32Array {
  const M = em.length;
  const T = unmatched.length;
  const S = M + 1; // last index = unmatched
  const back = new Int32Array(S * T);
  let prev = new Float64Array(S).fill(-Infinity);
  let cur = new Float64Array(S);
  for (let m = 0; m < M; m++) prev[m] = Number.isNaN(em[m][0]) ? -Infinity : em[m][0];
  prev[M] = unmatched[0];
  for (let t = 1; t < T; t++) {
    let bestPrev = -Infinity, bestArg = M;
    for (let m = 0; m < S; m++) if (prev[m] > bestPrev) { bestPrev = prev[m]; bestArg = m; }
    for (let m = 0; m < S; m++) {
      const e = m === M ? unmatched[t] : em[m][t];
      if (Number.isNaN(e)) { cur[m] = -Infinity; back[t * S + m] = m; continue; }
      const stay = prev[m];
      const sw = bestPrev - penalty;
      if (stay >= sw) { cur[m] = stay + e; back[t * S + m] = m; }
      else { cur[m] = sw + e; back[t * S + m] = bestArg; }
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  let m = 0, best = -Infinity;
  for (let k = 0; k < S; k++) if (prev[k] > best) { best = prev[k]; m = k; }
  const labels = new Int32Array(T);
  for (let t = T - 1; t >= 0; t--) {
    labels[t] = m === M ? -1 : m;
    m = back[t * S + m];
  }
  return labels;
}

export interface Run { label: number; start: number; end: number }

export function runs(labels: Int32Array): Run[] {
  const out: Run[] = [];
  let s = 0;
  for (let t = 1; t <= labels.length; t++) {
    if (t === labels.length || labels[t] !== labels[s]) {
      out.push({ label: labels[s], start: s, end: t });
      s = t;
    }
  }
  return out;
}
