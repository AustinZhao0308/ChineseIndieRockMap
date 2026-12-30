import { randomInt, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Guitar,
  Headphones,
  Mic,
  Disc3,
  Music2,
  Radio,
  Drum,
  CassetteTape,
  Piano,
  AudioLines,
  Speaker,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import sharp from "sharp";

function shuffle<T>(items: T[]) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
// Independent rasterizations keep symbol names and matching indices off the wire.
async function render(icons: LucideIcon[], guide = false) {
  const groups = icons.map((icon, i) => {
    const size = randomInt(58, 67);
    const svg = renderToStaticMarkup(
      createElement(icon, {
        size,
        color: guide ? "#ffb27c" : "#f7f1e7",
        strokeWidth: randomInt(17, 22) / 10,
      }),
    );
    return `<g transform="translate(${i * 96 + 48} 48) rotate(${randomInt(-12, 13)}) translate(${-size / 2} ${-size / 2})">${svg}</g>`;
  });
  return (
    await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${96 * icons.length}" height="96">${groups.join("")}</svg>`,
      ),
    )
      .png()
      .toBuffer()
  ).toString("base64");
}

// Non-musical sound effects for the screen-reader alternative. Each cue is
// independently rendered even when it represents the same sound as a pad.
// The wire format is always a fixed-length mono PCM WAV, with no labels.
function renderCue(sound: number) {
  const rate = 8000;
  const frames = 5120;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * 2, 40);
  const timbre = sound % 4;
  const start = randomInt(20, 65) / 1000;
  const second = randomInt(250, 320) / 1000;
  const pitch = randomInt(94, 107) / 100;
  const gain = randomInt(16500, 20400);
  const wave = (cycles: number) => Math.sin(2 * Math.PI * pitch * cycles);
  for (let i = 0; i < frames; i++) {
    const elapsed = i / rate - start;
    const t = sound >= 4 && elapsed >= second ? elapsed - second : elapsed;
    if (t < 0 || t > 0.23) continue;
    const envelope = Math.min(1, t * 220, (0.23 - t) * 30);
    let value: number;
    switch (timbre) {
      case 0: // Low knock
        value = wave(190 * t + 1 - Math.exp(-90 * t)) * Math.exp(-17 * t);
        break;
      case 1: // Short brush of air
        value = (Math.random() * 2 - 1) * Math.exp(-8 * t);
        break;
      case 2: // High metallic click
        value = (wave(1370 * t) + 0.6 * wave(2153 * t)) * Math.exp(-19 * t) * 0.6;
        break;
      default: // Rising electronic sweep
        value = wave(330 * t + 2100 * t * t) * Math.exp(-4 * t) * 0.72;
    }
    wav.writeInt16LE(Math.round(gain * envelope * value), 44 + i * 2);
  }
  return wav.toString("base64");
}

export function soundcheck(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS soundchecks(
 id TEXT PRIMARY KEY,subject TEXT,owner INTEGER,ip TEXT,created INTEGER,answer TEXT);
 CREATE INDEX IF NOT EXISTS soundcheck_time ON soundchecks(created);`);
  const issue = db.transaction(
    (subject: string, owner: number, ip: string, answer: string) => {
      const now = Date.now();
      db.prepare("DELETE FROM soundchecks WHERE created<=?").run(now - 300000);
      const limit = db
        .prepare(
          `SELECT 1 WHERE (SELECT count(*) FROM soundchecks WHERE ip=?)>=20
 OR (SELECT count(*) FROM soundchecks WHERE subject=?)>=6
 OR (SELECT count(*) FROM soundchecks WHERE created>?)>=100`,
        )
        .get(ip, subject, now - 60000);
      if (limit) return null;
      const id = randomUUID();
      db.prepare("INSERT INTO soundchecks VALUES(?,?,?,?,?,?)").run(
        id,
        subject,
        owner,
        ip,
        now,
        answer,
      );
      return id;
    },
  );
  const consume = db.prepare(
    "UPDATE soundchecks SET answer=NULL WHERE id=? AND answer IS NOT NULL",
  );
  const read = db.prepare(
    "SELECT answer FROM soundchecks WHERE id=? AND subject=? AND owner=? AND ip=? AND created>? AND answer IS NOT NULL",
  );
  const check = db.transaction(
    (
      id: unknown,
      answer: unknown,
      subject: string,
      owner: number,
      ip: string,
    ) => {
      if (typeof id !== "string" || id.length !== 36) return false;
      const row = read.get(id, subject, owner, ip, Date.now() - 120000) as
        | { answer: string }
        | undefined;
      if (!row) return false;
      consume.run(id);
      return row.answer === answer;
    },
  );
  return {
    async create(subject: string, owner: number, ip: string, audio = false) {
      const order = shuffle([0, 1, 2, 3, 4, 5, 6, 7]).slice(0, 4);
      const puzzleId = issue.immediate(subject, owner, ip, order.join(""));
      if (!puzzleId) return null;
      if (audio) {
        const sounds = shuffle([0, 1, 2, 3, 4, 5, 6, 7]);
        return {
          puzzleId,
          cues: order.map((index) => renderCue(sounds[index])),
          pads: sounds.map(renderCue),
        };
      }
      const icons = shuffle([
        Guitar,
        Headphones,
        Mic,
        Disc3,
        Music2,
        Radio,
        Drum,
        CassetteTape,
        Piano,
        AudioLines,
        Speaker,
        Volume2,
      ]).slice(0, 8);
      const [guide, ...pads] = await Promise.all([
        render(
          order.map((i) => icons[i]),
          true,
        ),
        ...icons.map((icon) => render([icon])),
      ]);
      return { puzzleId, guide, pads };
    },
    check: check.immediate,
  };
}
