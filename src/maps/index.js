import { ARCHIPELAGO } from './archipelago.js';
import { DEMO } from './demo.js';
import { SCHOOL } from './school.js';

// Карты по полю высот, выбираются параметром ?map=<id> (игра и стенд src/debug/map-viewer.html).
// Без параметра — демо. school — песочница уроков (src/maps/school.js).
export const MAPS = { demo: DEMO, archipelago: ARCHIPELAGO, school: SCHOOL };
