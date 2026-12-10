'use strict';
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Seeded random numbers for tools/fuzz3: FNV-1a of the seed text into four lanes, then sfc32.

function fnv(text, salt) {
  let h = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function makeRandom(seed, index) {
  const text = `${seed}#${index}`;
  let a = fnv(text, 0x1234567);
  let b = fnv(text, 0x89abcde);
  let c = fnv(text, 0x2468ace);
  let d = fnv(text, 0x13579bd) | 1;
  const next = () => {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  const R = {
    next,
    int: (n) => Math.floor(next() * n),
    between: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    p: (prob) => next() < prob,
    pick: (list) => list[Math.floor(next() * list.length)],
    some(list, max) {
      const copy = list.slice();
      const out = [];
      const n = Math.min(copy.length, 1 + Math.floor(next() * max));
      while (out.length < n) out.push(copy.splice(Math.floor(next() * copy.length), 1)[0]);
      return out;
    },
    // [[weight, value], ...]
    choose(pairs) {
      let total = 0;
      for (const [w] of pairs) total += w;
      let x = next() * total;
      for (const [w, v] of pairs) {
        x -= w;
        if (x < 0) return v;
      }
      return pairs[pairs.length - 1][1];
    },
  };
  return R;
}

module.exports = { makeRandom };
