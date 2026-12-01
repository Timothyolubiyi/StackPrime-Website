import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const docs = path.join(root, 'frontend', 'public', 'manuals');
const logo = path.join(root, 'api', 'src', 'assets', 'brand', 'stackprime-letterhead.png');

const manuals = [
  {
    source: 'SP-VAS-Windows-Installation-Manual.md',
    output: 'SP-VAS-Windows-Installation-Manual-v3.pdf',
    title: 'SP VAS PREMIUM',
    subtitle: 'WINDOWS USER INSTALLATION MANUAL'
  },
  {
    source: 'SP-VAS-Service-Discovery-Guide.md',
    output: 'SP-VAS-Service-Discovery-Guide-v3.pdf',
    title: 'SP VAS PREMIUM',
    subtitle: 'SAFE_DISCOVERY & SERVICE DISCOVERY GUIDE'
  },
  {
    source: 'SP-VAS-Agent-Cross-Platform-Installation-Manual.md',
    output: 'SP-VAS-Agent-Cross-Platform-Installation-Manual-v1.pdf',
    title: 'SP VAS PREMIUM',
    subtitle: 'CROSS-PLATFORM AGENT INSTALLATION MANUAL'
  }
];

function generate(item) {
  return new Promise((resolve, reject) => {
    const source = path.join(docs, item.source);
    const target = path.join(docs, item.output);
    const markdown = fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, '');
    const doc = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      margin: { top: 58, bottom: 40, left: 58, right: 58 },
      info: {
        Title: `${item.title} - ${item.subtitle}`,
        Author: 'StackPrime Consulting Ltd',
        Subject: 'SP VAS product documentation'
      }
    });
    const stream = fs.createWriteStream(target);
    doc.pipe(stream);

    const navy = '#0F2E4D';
    const blue = '#17406B';
    const muted = '#566775';

    if (fs.existsSync(logo)) {
      try { doc.image(logo, 58, 35, { fit: [170, 48] }); } catch {}
    } else {
      doc.font('Helvetica-Bold').fontSize(15).fillColor(navy)
        .text('STACKPRIME', 58, 42);
      doc.font('Helvetica').fontSize(8).fillColor(muted)
        .text('SECURE  SCALABLE  CONNECTED', 58, 61);
    }

    doc.moveDown(3);
    doc.font('Helvetica-Bold').fontSize(17).fillColor(navy)
      .text(item.title, { align: 'left' });
    doc.moveDown(0.25);
    doc.font('Helvetica-Bold').fontSize(11).fillColor(blue)
      .text(item.subtitle);
    doc.moveDown(0.8);
    doc.moveTo(58, doc.y).lineTo(537, doc.y).strokeColor(blue).lineWidth(1.2).stroke();
    doc.moveDown(1);

    const lines = markdown.split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        doc.moveDown(0.35);
        continue;
      }

      if (line.startsWith('# ')) {
        doc.font('Helvetica-Bold').fontSize(15).fillColor(navy)
          .text(line.slice(2), { paragraphGap: 5 });
      } else if (line.startsWith('## ')) {
        doc.font('Helvetica-Bold').fontSize(12).fillColor(blue)
          .text(line.slice(3), { paragraphGap: 4 });
      } else if (line.startsWith('### ')) {
        doc.font('Helvetica-Bold').fontSize(10).fillColor(navy)
          .text(line.slice(4), { paragraphGap: 3 });
      } else if (line.startsWith('- ')) {
        doc.font('Helvetica').fontSize(9).fillColor('#182632')
          .text(`•  ${line.slice(2).replace(/\*\*/g, '').replace(/`/g, '')}`, {
            indent: 10, width: 465, paragraphGap: 2
          });
      } else if (/^\d+\.\s/.test(line)) {
        doc.font('Helvetica').fontSize(9).fillColor('#182632')
          .text(line.replace(/\*\*/g, '').replace(/`/g, ''), {
            indent: 10, width: 465, paragraphGap: 2
          });
      } else {
        doc.font('Helvetica').fontSize(9).fillColor('#182632')
          .text(line.replace(/\*\*/g, '').replace(/`/g, ''), {
            width: 479, align: 'left', paragraphGap: 3
          });
      }
    }

    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(8).fillColor(muted);
      doc.text(
        'StackPrime Consulting Ltd  |  Confidential product documentation',
        58, 775, { width: 350, lineBreak: false }
      );
      doc.text(`Page ${i + 1}`, 460, 775, {
        width: 77, align: 'right', lineBreak: false
      });
    }

    doc.end();
    stream.on('finish', () => resolve(target));
    stream.on('error', reject);
  });
}

for (const manual of manuals) {
  const file = await generate(manual);
  console.log(`Generated: ${file}`);
}







