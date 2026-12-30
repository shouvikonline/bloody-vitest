import {rand} from './rand.js';

export function add(a, b) {
  return a + b;
}

export function roll() {
  return rand() * 6;
}
