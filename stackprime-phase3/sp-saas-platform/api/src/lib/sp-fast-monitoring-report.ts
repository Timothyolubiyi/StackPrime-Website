import PDFDocument from 'pdfkit';

export type SpFastReportEvent = {
  id: string;
  eventType: 'MONITORING_RUN' | 'ALERT_INCIDENT';
  title: string;
  status: string;
  occurredAt: Date;
  targetName?: string | null;
  address?: string | null;
  protocol?: string | null;
  regionCode?: string | null;
  latencyMs?: number | null;
  jitterMs?: number | null;
  packetLossPct?: number | null;
  availabilityPct?: number | null;
  downloadMbps?: number | null;
  uploadMbps?: number | null;
  error?: string | null;
  details?: unknown;
};

export type SpFastReportData = {
  organisationName: string;
  reportTitle: string;
  reportType: string;
  generatedAt: Date;
  periodStart?: Date;
  periodEnd?: Date;
  events: SpFastReportEvent[];
};

export async function renderSpFastMonitoringReport(
  data: SpFastReportData,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 52, bottom: 52, left: 48, right: 48 },
      bufferPages: true,
      info: {
        Title: data.reportTitle,
        Author: 'StackPrime Consulting Ltd',
        Subject: 'SP Fast Enterprise monitoring report',
      },
    });

    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const heading = (value: string) => {
      doc.moveDown(0.7);
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#12345A').text(value);
      doc.moveDown(0.3);
      doc.font('Helvetica').fontSize(9).fillColor('#222222');
    };

    const line = (label: string, value: unknown) => {
      if (value === null || value === undefined || value === '') return;
      doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(String(value));
    };

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#12345A')
      .text('STACKPRIME', { align: 'left' });
    doc.font('Helvetica').fontSize(9).fillColor('#555555')
      .text('SECURE SCALABLE CONNECTED');
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fontSize(16).fillColor('#12345A')
      .text(data.reportTitle);
    doc.moveDown(0.4);

    doc.font('Helvetica').fontSize(9).fillColor('#222222');
    line('Product', 'SP Fast Enterprise');
    line('Organisation', data.organisationName);
    line('Report type', data.reportType);
    line('Generated', data.generatedAt.toISOString());
    if (data.periodStart) line('Period start', data.periodStart.toISOString());
    if (data.periodEnd) line('Period end', data.periodEnd.toISOString());

    heading('Event summary');
    line('Total events', data.events.length);
    line(
      'Monitoring runs',
      data.events.filter((event) => event.eventType === 'MONITORING_RUN').length,
    );
    line(
      'Alert incidents',
      data.events.filter((event) => event.eventType === 'ALERT_INCIDENT').length,
    );

    heading('Recorded events');

    if (data.events.length === 0) {
      doc.text('No monitoring events were recorded for the selected period.');
    }

    data.events.forEach((event, index) => {
      if (doc.y > 690) doc.addPage();

      doc.font('Helvetica-Bold').fontSize(10).fillColor('#12345A')
        .text(`${index + 1}. ${event.title}`);
      doc.font('Helvetica').fontSize(8).fillColor('#222222');

      line('Event ID', event.id);
      line('Event type', event.eventType);
      line('Status', event.status);
      line('Occurred', event.occurredAt.toISOString());
      line('Target', event.targetName);
      line('Address', event.address);
      line('Protocol', event.protocol);
      line('Probe region', event.regionCode);
      line('Latency (ms)', event.latencyMs);
      line('Jitter (ms)', event.jitterMs);
      line('Packet loss (%)', event.packetLossPct);
      line('Availability (%)', event.availabilityPct);
      line('Download (Mbps)', event.downloadMbps);
      line('Upload (Mbps)', event.uploadMbps);
      line('Error', event.error);

      if (event.details !== undefined && event.details !== null) {
        line('Details', JSON.stringify(event.details));
      }

      doc.moveDown(0.6);
    });

    const range = doc.bufferedPageRange();
    for (let page = range.start; page < range.start + range.count; page += 1) {
      doc.switchToPage(page);
      doc.font('Helvetica').fontSize(8).fillColor('#777777')
        .text(
          'StackPrime Consulting Ltd | SP Fast Enterprise',
          48,
          770,
          { width: 360, lineBreak: false },
        );
      doc.text(`Page ${page + 1} of ${range.count}`, 400, 770, {
        width: 147,
        align: 'right',
        lineBreak: false,
      });
    }

    doc.end();
  });
}
