// A task's mark: the silhouette of the thing its name began with, in the
// name's colour, and both kept when the task is given another name. A tag
// of other words, or none, has a square.

import { colourOf, thingOf } from './tasks.js';
import { THING_PATHS } from './things.js';

const SQUARE = 'M176 96h160a80 80 0 0 1 80 80v160a80 80 0 0 1-80 80H176a80 80 0 0 1-80-80V176a80 80 0 0 1 80-80z';

export function taskMark(tag) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 512 512');
  svg.setAttribute('class', 'mark');
  svg.setAttribute('aria-hidden', 'true');
  svg.dataset.colour = colourOf(tag) || '';
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', Object.hasOwn(THING_PATHS, thingOf(tag)) ? THING_PATHS[thingOf(tag)] : SQUARE);
  svg.append(path);
  return svg;
}
