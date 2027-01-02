import { randomFrom } from './compose.js';
import { addPlays, emptyLibrary, FLAG } from './history.js';
import { artistKey } from './text.js';

// A fictional listener. Every artist and title is invented; scenes come and go the way real phases do.
const SCENES = [
  { genre: 'dream pop', hours: [20, 24], artists: ['Paper Lanterns', 'Halcyon Drive', 'Mira Vale', 'Soft Harbor', 'Glasshouse Choir'] },
  { genre: 'indie rock', hours: [15, 20], artists: ['Static Bloom', 'The Night Ferries', 'Cedar Avenue', 'Low Ceiling', 'Parade Rest'] },
  { genre: 'electronic', hours: [21, 25], artists: ['Neon Atlas', 'Kilowatt Garden', 'Subframe', 'Ondine 88', 'Tape Delay Tokyo'] },
  { genre: 'jazz', hours: [7, 11], artists: ['Velvet Transit', 'Odile Marsh Trio', 'Blue Hour Union', 'Ferris & Low'] },
  { genre: 'soul', hours: [17, 22], artists: ['Josephine Rook', 'Marlow Grey', 'Sunday Ministry', 'Tallulah James'] },
  { genre: 'folk', hours: [8, 13], artists: ['Wren Hollow', 'Isaac Thorne', 'The Paper Moons', 'Alder & Ash'] },
  { genre: 'hip-hop', hours: [12, 19], artists: ['Cass Meridian', 'Young Almanac', 'Dela Noor', 'Third Rail'] },
];
export const inventedArtists = new Set(SCENES.flatMap((scene) => scene.artists));
const FIRST = ['Slow', 'Golden', 'Paper', 'Midnight', 'Copper', 'Second', 'Hollow', 'Electric', 'Quiet', 'Northern', 'Velvet', 'Broken', 'Silver', 'Distant', 'Summer', 'Winter', 'Borrowed', 'Open', 'Little', 'Last'];
const SECOND = ['Weather', 'Signal', 'Avenue', 'Hours', 'Tide', 'Letters', 'Machines', 'Gardens', 'Motel', 'Static', 'Daylight', 'Company', 'Rooms', 'Satellites', 'Thunder', 'Kites', 'Harbor', 'Mirrors', 'Train', 'Fever'];

export function samplePlays({ seed = 11, days = 730, end = Date.UTC(2026, 11, 20, 20) } = {}) {
  const random = randomFrom(seed), pick = (list) => list[Math.floor(random() * list.length)], songs = [], taken = new Set();
  SCENES.forEach((scene, group) => scene.artists.forEach((artist) => {
    const love = 0.25 + random() ** 2;
    for (let n = 0; n < 9; n++) {
      let title;
      do title = pick(FIRST) + ' ' + pick(SECOND); while (taken.has(title));
      taken.add(title);
      const phase = random() * days;
      songs.push({ artist, title, group, appeal: love * (0.15 + random() ** 2.5), length: Math.round(150000 + random() * 130000), born: phase * 0.8, fade: 40 + random() * 500 });
    }
  }));
  const phases = SCENES.map(() => ({ center: random() * days, width: 60 + random() * 160, floor: 0.12 + random() * 0.25 }));
  const plays = [];
  for (let day = 0; day < days; day++) {
    const midnight = end - (days - day) * 86400000 - 20 * 3600000, sittings = random() < 0.12 ? 0 : 1 + Math.floor(random() * 2.4);
    for (let n = 0; n < sittings; n++) {
      const weights = SCENES.map((_, g) => phases[g].floor + Math.exp(-(((day - phases[g].center) / phases[g].width) ** 2)));
      const group = draw(weights, random), [from, to] = SCENES[group].hours;
      let time = midnight + (from + random() * (to - from)) * 3600000;
      const length = 3 + Math.floor(random() * 13);
      for (let i = 0; i < length; i++) {
        const near = songs.filter((s) => s.born <= day && (s.group === group || random() < 0.06));
        if (!near.length) break;
        const song = near[draw(near.map((s) => s.appeal * (0.08 + Math.exp(-(day - s.born) / s.fade))), random)];
        const skip = random() < 0.16 - 0.12 * Math.min(1, song.appeal), ms = skip ? Math.round(4000 + random() * 24000) : random() < 0.93 ? song.length : Math.round(song.length * random());
        time += ms + 1500;
        plays.push({ title: song.title, artist: song.artist, album: null, uri: null, ms, date: time,
          flags: ((skip ? 2 : 1) << FLAG.skip.shift) | (1 << FLAG.shuffle.shift) | ((i === 0 || random() < 0.2 ? 2 : 1) << FLAG.start.shift) | ((skip ? 2 : 1) << FLAG.end.shift) });
      }
    }
  }
  return plays;
}

function draw(weights, random) {
  let total = 0;
  for (const w of weights) total += w;
  let at = random() * total;
  for (let i = 0; i < weights.length; i++) if ((at -= weights[i]) <= 0) return i;
  return weights.length - 1;
}

export function sampleLibrary(options) {
  const { library } = addPlays(emptyLibrary(), samplePlays(options));
  return { library, genres: Object.fromEntries(SCENES.flatMap((s) => s.artists.map((a) => [artistKey(a), [s.genre]]))) };
}
