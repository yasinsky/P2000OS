import { deflateRawSync } from "node:zlib";

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Hand-rolled zip writer for tests: deflated entries, no extras. */
export function makeZip(files: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = Buffer.from(name);
    const raw = Buffer.from(text);
    const packed = deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(8, 10);
    head.writeUInt32LE(crc32(raw), 16); head.writeUInt32LE(packed.length, 20); head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(nameBytes.length, 28); head.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    central.push(head, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const paragraph = (text: string, properties = "") => `<a:p>${properties}<a:r><a:t>${text}</a:t></a:r></a:p>`;
const shape = (placeholder: string | null, paragraphs: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1" name="s"/><p:cNvSpPr/><p:nvPr>${placeholder ? `<p:ph type="${placeholder}"/>` : ""}</p:nvPr></p:nvSpPr><p:txBody>${paragraphs}</p:txBody></p:sp>`;

export type TestSlide = { title?: string; bullets?: string[]; text?: string[]; notes?: string };

/** A small but structurally real .pptx: slides listed out of file order, notes via relationships. */
export function makePptx(slides: TestSlide[], options: { title?: string; reverseFiles?: boolean } = {}): Uint8Array {
  const files: Record<string, string> = {};
  const order = slides.map((_, index) => index);
  files["[Content_Types].xml"] = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';
  if (options.title) files["docProps/core.xml"] = `<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${options.title}</dc:title></cp:coreProperties>`;
  files["ppt/presentation.xml"] = `<p:presentation ${NS}><p:sldIdLst>${order.map((i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst></p:presentation>`;
  files["ppt/_rels/presentation.xml.rels"] = `<Relationships>${order.map((i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slides.length - i}.xml"/>`).join("")}</Relationships>`;
  slides.forEach((slide, index) => {
    const number = slides.length - index; // file names run opposite to deck order
    const parts = [
      slide.title ? shape(index === 0 ? "ctrTitle" : "title", paragraph(slide.title)) : "",
      slide.bullets?.length ? shape("body", slide.bullets.map((bullet) => paragraph(bullet.replace(/^>/, ""), bullet.startsWith(">") ? '<a:pPr lvl="1"/>' : "")).join("")) : "",
      slide.text?.length ? shape(null, slide.text.map((line) => paragraph(line, "<a:pPr><a:buNone/></a:pPr>")).join("")) : "",
      shape("sldNum", paragraph("7")),
    ];
    files[`ppt/slides/slide${number}.xml`] = `<p:sld ${NS}><p:cSld><p:spTree>${parts.join("")}</p:spTree></p:cSld></p:sld>`;
    if (slide.notes) {
      files[`ppt/slides/_rels/slide${number}.xml.rels`] = `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${number}.xml"/></Relationships>`;
      files[`ppt/notesSlides/notesSlide${number}.xml`] = `<p:notes ${NS}><p:cSld><p:spTree>${shape("sldImg", "")}${shape("body", paragraph(slide.notes))}</p:spTree></p:cSld></p:notes>`;
    }
  });
  return makeZip(files);
}
