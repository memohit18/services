import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { EnhancedResumePayload } from './resume-enhance.schema';

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 48;
const MARGIN_TOP = 48;
const MARGIN_BOTTOM = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

function clean(value?: string | null) {
  return (value || '').replace(/\s+/g, ' ').trim();
}

function wrapLines(
  text: string,
  measure: (line: string) => number,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const next = `${current} ${words[i]}`;
    if (measure(next) <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Clean single-column resume PDF from structured content.
 * Pixel-perfect clone of an uploaded PDF is not feasible; this keeps
 * section structure (summary / experience / skills / education) for export.
 */
export async function generateResumePdf(
  data: EnhancedResumePayload,
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN_TOP;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN_BOTTOM) {
      page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN_TOP;
    }
  };

  const drawText = (
    text: string,
    opts: {
      size: number;
      bold?: boolean;
      color?: ReturnType<typeof rgb>;
      gapAfter?: number;
      indent?: number;
    },
  ) => {
    const usedFont = opts.bold ? fontBold : font;
    const measure = (line: string) => usedFont.widthOfTextAtSize(line, opts.size);
    const indent = opts.indent ?? 0;
    const lines = wrapLines(text, measure, CONTENT_WIDTH - indent);
    for (const line of lines) {
      ensureSpace(opts.size + 4);
      page.drawText(line, {
        x: MARGIN_X + indent,
        y: y - opts.size,
        size: opts.size,
        font: usedFont,
        color: opts.color ?? rgb(0.12, 0.12, 0.14),
      });
      y -= opts.size + 3;
    }
    y -= opts.gapAfter ?? 2;
  };

  const section = (title: string) => {
    ensureSpace(28);
    y -= 8;
    drawText(title.toUpperCase(), {
      size: 11,
      bold: true,
      color: rgb(0.15, 0.35, 0.55),
      gapAfter: 2,
    });
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: PAGE_WIDTH - MARGIN_X, y },
      thickness: 0.8,
      color: rgb(0.75, 0.8, 0.85),
    });
    y -= 10;
  };

  const name = clean(data.fullName) || 'Resume';
  drawText(name, { size: 20, bold: true, gapAfter: 4 });

  const headline = clean(data.headline);
  if (headline) {
    drawText(headline, {
      size: 11,
      color: rgb(0.25, 0.3, 0.35),
      gapAfter: 4,
    });
  }

  const contactBits = [
    clean(data.email),
    clean(data.phone),
    clean(data.location),
    ...(data.links || []).map(clean).filter(Boolean),
  ].filter(Boolean);
  if (contactBits.length) {
    drawText(contactBits.join('  ·  '), {
      size: 9,
      color: rgb(0.35, 0.38, 0.42),
      gapAfter: 8,
    });
  }

  const summary = clean(data.summary);
  if (summary) {
    section('Summary');
    drawText(summary, { size: 10, gapAfter: 6 });
  }

  if (data.experience?.length) {
    section('Experience');
    for (const job of data.experience) {
      const role = clean(job.role);
      const company = clean(job.company);
      const dates = [clean(job.startDate), clean(job.endDate)]
        .filter(Boolean)
        .join(' – ');
      drawText([role, company].filter(Boolean).join(' · '), {
        size: 11,
        bold: true,
        gapAfter: 1,
      });
      if (dates) {
        drawText(dates, {
          size: 9,
          color: rgb(0.4, 0.42, 0.45),
          gapAfter: 2,
        });
      }
      const description = (job.description || '').trim();
      if (description) {
        for (const rawLine of description.split(/\n+/)) {
          const line = rawLine.trim();
          if (!line) continue;
          const bullet = line.startsWith('•') || line.startsWith('-')
            ? line.replace(/^[-•]\s*/, '')
            : line;
          drawText(`• ${bullet}`, { size: 10, indent: 8, gapAfter: 1 });
        }
      }
      y -= 6;
    }
  }

  if (data.skills?.length) {
    section('Skills');
    const skillLine = data.skills
      .map((skill) => clean(skill.name))
      .filter(Boolean)
      .join(' · ');
    if (skillLine) {
      drawText(skillLine, { size: 10, gapAfter: 6 });
    }
  }

  if (data.education?.length) {
    section('Education');
    for (const edu of data.education) {
      const title = [clean(edu.degree), clean(edu.field)]
        .filter(Boolean)
        .join(', ');
      const institution = clean(edu.institution);
      drawText([title, institution].filter(Boolean).join(' · '), {
        size: 10,
        bold: true,
        gapAfter: 1,
      });
      const dates = [clean(edu.startDate), clean(edu.endDate)]
        .filter(Boolean)
        .join(' – ');
      if (dates) {
        drawText(dates, {
          size: 9,
          color: rgb(0.4, 0.42, 0.45),
          gapAfter: 4,
        });
      } else {
        y -= 4;
      }
    }
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
