// The test of past months, in a worker of its own. It rebuilds the engine many times, so it must not stand in anyone's way, and its
// memory goes back when it is closed.
import { backtests } from '../core/evaluate.js';

self.onmessage = ({ data: library }) => self.postMessage(backtests(library, ['favorites', 'forgotten']));
