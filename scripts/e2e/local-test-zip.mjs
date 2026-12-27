// @ts-check
// For the tests here alone: a small zip, as GitHub's releases and Convex make them.
import { crc32, deflateRawSync } from "node:zlib";

/** @param {Record<string, string | Buffer>} files in ASCII, where they are text */
export function zipOf(files, method = 8) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const bytes = method === 8 ? deflateRawSync(content) : Buffer.from(content);
    const both = Buffer.alloc(26);
    both.writeUInt16LE(20, 0);
    both.writeUInt16LE(method, 4);
    both.writeUInt32LE(crc32(content), 10);
    both.writeUInt32LE(bytes.length, 14);
    both.writeUInt32LE(content.length, 18);
    both.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), both, Buffer.from(name), bytes]);
    list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), both, place, Buffer.from(name));
    parts.push(local);
    at += local.length;
  }
  const count = Object.keys(files).length;
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(Buffer.concat(list).length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}
