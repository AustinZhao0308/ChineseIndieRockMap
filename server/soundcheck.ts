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
    async create(subject: string, owner: number, ip: string) {
      const order = shuffle([0, 1, 2, 3, 4, 5, 6, 7]).slice(0, 4);
      const puzzleId = issue.immediate(subject, owner, ip, order.join(""));
      if (!puzzleId) return null;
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
