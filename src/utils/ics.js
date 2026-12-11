function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcsUtc(isoOrDate) {
  const dt = new Date(isoOrDate);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}` +
    `T${pad(dt.getUTCHours())}${pad(dt.getUTCMinutes())}${pad(dt.getUTCSeconds())}Z`
  );
}

export function buildConsultationIcs({ lead, sender = {}, durationMinutes = 30 }) {
  if (!lead?.consultation_at || Number.isNaN(Date.parse(lead.consultation_at))) {
    throw new Error('Lead does not have a valid consultation_at timestamp');
  }

  const start = new Date(lead.consultation_at);
  const end = new Date(start.getTime() + Math.max(15, Number(durationMinutes || 30)) * 60_000);
  const uid = `phcf-consult-${lead.id || 'lead'}-${start.getTime()}@ph-client-finder.local`;
  const summary = `Website Consultation — ${lead.name || 'Client'}`;

  const findings = (lead.audit_findings || [])
    .filter((f) => f.safe_for_outreach)
    .slice(0, 3)
    .map((f) => `- ${f.label}`)
    .join('\n');

  const descParts = [
    `Business: ${lead.name || ''}${lead.city ? ` (${lead.city})` : ''}`,
    lead.phone_display || lead.phone_raw ? `Phone: ${lead.phone_display || lead.phone_raw}` : '',
    lead.email ? `Email: ${lead.email}` : '',
    lead.meeting_link ? `Meeting Link: ${lead.meeting_link}` : '',
    findings ? `Audit Notes:\n${findings}` : '',
    `Host: ${sender.sender_name || 'Mark Kevin'} (${sender.sender_phone || ''} / ${sender.sender_email || ''})`,
  ].filter(Boolean);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PH Client Finder//Consultation Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
  ];

  if (lead.meeting_link) {
    lines.push(`LOCATION:${escapeIcsText(lead.meeting_link)}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
