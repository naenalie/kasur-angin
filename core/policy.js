// Tiny multilayer perceptron used by the learned controller.
// params = { nIn, nHidden, w: Float64Array | number[] } with weights laid out
// as [W1 (nHidden x nIn), b1 (nHidden), w2 (nHidden), b2 (1)].

export function paramCount(nIn, nHidden) {
  return nHidden * nIn + nHidden + nHidden + 1;
}

export function makeParams(nIn, nHidden, w) {
  return { nIn, nHidden, w: w ? Float64Array.from(w) : new Float64Array(paramCount(nIn, nHidden)) };
}

const hidden = new Float64Array(64);

// Returns one value in (-1, 1).
export function mlpForward(params, x) {
  const { nIn, nHidden, w } = params;
  let o = 0;
  const b1 = nHidden * nIn, w2 = b1 + nHidden, b2 = w2 + nHidden;
  for (let h = 0; h < nHidden; h++) {
    let s = w[b1 + h];
    const row = h * nIn;
    for (let i = 0; i < nIn; i++) s += w[row + i] * x[i];
    hidden[h] = Math.tanh(s);
    o += w[w2 + h] * hidden[h];
  }
  return Math.tanh(o + w[b2]);
}

export function toJSON(params, meta = {}) {
  return { nIn: params.nIn, nHidden: params.nHidden, w: Array.from(params.w, (v) => +v.toFixed(5)), meta };
}

export function fromJSON(obj) {
  return makeParams(obj.nIn, obj.nHidden, obj.w);
}
