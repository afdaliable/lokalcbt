import { writeFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pkg = "http://schemas.openxmlformats.org/package/2006/relationships";
const lines = Array.from({ length: 40 }, (_, i) => [
  `${i + 1}. Berapa $${i}+1$?`,
  `A. ${i}`,
  `B. ${i + 1}`,
  `C. ${i + 2}`,
  "Kunci: B",
  "Poin: 2",
  "Tag: contoh, matematika",
  ...(i === 0
    ? ["Stimulus: Aritmetika | Tambahkan satu pada bilangan awal."]
    : i === 1
      ? ["Stimulus: Aritmetika"]
      : []),
]).flat();

const drawing = `<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="Contoh gambar"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="contoh.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
const xml = {
  "[Content_Types].xml":
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  "_rels/.rels": `<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/_rels/document.xml.rels": `<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/image" Target="media/contoh.png"/></Relationships>`,
  "word/document.xml": `<w:document xmlns:w="${word}" xmlns:r="${rel}"><w:body>${lines.map((line, i) => `<w:p><w:r><w:t>${line}</w:t>${i === 0 ? drawing : ""}</w:r></w:p>`).join("")}</w:body></w:document>`,
};
const files = Object.fromEntries(
  Object.entries(xml).map(([name, value]) => [name, strToU8(value)]),
);
files["word/media/contoh.png"] = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
writeFileSync(new URL("../../templates/import-soal.docx", import.meta.url), zipSync(files));
