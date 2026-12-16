import nodemailer from 'nodemailer';
import env from '../config/env.js';
import logger from '../utils/logger.js';

let transporter = null;

function getTransporter() {
  if (!transporter) {
    if (env.EMAIL_TRANSPORT === 'json') {
      transporter = nodemailer.createTransport({
        jsonTransport: true,
      });
    } else {
      transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth: {
          user: env.SMTP_USER,
          pass: env.SMTP_PASS,
        },
      });
    }
  }
  return transporter;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveAdminEmail(adminId) {
  if (adminId && env.ADMIN_EMAIL_MAP_PARSED[adminId]) {
    return env.ADMIN_EMAIL_MAP_PARSED[adminId];
  }
  return env.ADMIN_EMAIL || null;
}

function formatRoomLabel(room) {
  if (!room) return 'N/A';
  const parts = [room.room_type];
  if (room.room_no !== null && room.room_no !== undefined) {
    parts.push(`#${room.room_no}`);
  }
  parts.push(`Floor ${room.floor_no}`);
  if (room.building_type) {
    parts.push(`(${room.building_type} building)`);
  }
  return parts.join(' ');
}

export async function sendMail({ to, subject, text, html }) {
  if (!to) {
    logger.warn('Email skipped because recipient address is empty', { subject });
    return { skipped: true, reason: 'NO_RECIPIENT' };
  }

  const mailOptions = {
    from: env.EMAIL_FROM,
    to,
    subject,
    text,
    html,
  };

  const info = await getTransporter().sendMail(mailOptions);
  logger.info('Email dispatched', {
    to,
    subject,
    messageId: info.messageId,
    transport: env.EMAIL_TRANSPORT,
  });
  return { skipped: false, messageId: info.messageId };
}

export async function sendWorkerAssignedEmail(payload) {
  const { workerEmail, workerName, issueId, title, description, roomLabel, studentName } =
    payload;
  const subject = `[DCP] New Complaint Assigned: ${title}`;
  const text = [
    `Hello ${workerName || 'Worker'},`,
    '',
    'A new maintenance complaint has been assigned to you.',
    `Issue ID: ${issueId}`,
    `Title: ${title}`,
    `Description: ${description || 'No description provided'}`,
    `Room: ${roomLabel}`,
    `Reported By: ${studentName || 'Student'}`,
    '',
    'Please log in to your DCP Worker Dashboard to accept, update, or resolve this complaint.',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>New Complaint Assigned</h2>
      <p>Hello ${escapeHtml(workerName || 'Worker')},</p>
      <p>A new maintenance complaint has been assigned to you:</p>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issueId)}</li>
        <li><strong>Title:</strong> ${escapeHtml(title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(description || 'No description provided')}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Reported By:</strong> ${escapeHtml(studentName || 'Student')}</li>
      </ul>
      <p>Please log in to your DCP Worker Dashboard to accept, update, or resolve this complaint.</p>
    </div>
  `;

  return sendMail({ to: workerEmail, subject, text, html });
}

export async function sendAdminNoWorkerEmail(payload) {
  const { adminId, issueId, title, description, roomLabel, studentName } = payload;
  const adminEmail = resolveAdminEmail(adminId);
  if (!adminEmail) {
    logger.warn(
      'Admin notification skipped: Admin table has no email column and ADMIN_EMAIL is not configured',
      { adminId, issueId }
    );
    return { skipped: true, reason: 'ADMIN_EMAIL_NOT_CONFIGURED' };
  }

  const subject = `[DCP] Action Required (No Worker Available): ${title}`;
  const text = [
    'Hello Admin,',
    '',
    'A complaint was submitted for a room with no available workers and has been routed directly to you.',
    `Issue ID: ${issueId}`,
    `Title: ${title}`,
    `Description: ${description || 'No description provided'}`,
    `Room: ${roomLabel}`,
    `Reported By: ${studentName || 'Student'}`,
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>Complaint Routed to Admin (No Worker Available)</h2>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issueId)}</li>
        <li><strong>Title:</strong> ${escapeHtml(title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(description || 'No description provided')}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Reported By:</strong> ${escapeHtml(studentName || 'Student')}</li>
      </ul>
    </div>
  `;

  return sendMail({ to: adminEmail, subject, text, html });
}

export async function sendAdminWorkerRejectedEmail(payload) {
  const {
    adminId,
    issueId,
    title,
    description,
    roomLabel,
    workerName,
    workerEmail,
    reason,
  } = payload;
  const adminEmail = resolveAdminEmail(adminId);
  if (!adminEmail) {
    logger.warn(
      'Admin rejection alert skipped: Admin table has no email column and ADMIN_EMAIL is not configured',
      { adminId, issueId }
    );
    return { skipped: true, reason: 'ADMIN_EMAIL_NOT_CONFIGURED' };
  }

  const subject = `[DCP] Worker Rejected Complaint: ${title}`;
  const text = [
    'Hello Admin,',
    '',
    'A worker has rejected an assigned complaint. The complaint remains open and has been routed to you.',
    `Issue ID: ${issueId}`,
    `Title: ${title}`,
    `Description: ${description || 'No description provided'}`,
    `Room: ${roomLabel}`,
    `Worker: ${workerName} (${workerEmail})`,
    `Rejection Reason: ${reason}`,
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>Worker Rejected Assigned Complaint</h2>
      <p>The complaint remains open and has been routed to the Admin dashboard.</p>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issueId)}</li>
        <li><strong>Title:</strong> ${escapeHtml(title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(description || 'No description provided')}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Worker:</strong> ${escapeHtml(workerName)} (${escapeHtml(workerEmail)})</li>
        <li><strong>Rejection Reason:</strong> ${escapeHtml(reason)}</li>
      </ul>
    </div>
  `;

  return sendMail({ to: adminEmail, subject, text, html });
}

export async function sendEscalationEmail(level, recipientEmail, issue) {
  const levelLabel = level === 'TOP' ? 'Top-Level' : 'Middle-Level';
  const roomLabel = formatRoomLabel(issue.room);
  const studentName = issue.student
    ? `${issue.student.first_name} ${issue.student.last_name}`.trim()
    : 'Student';
  const workerInfo = issue.worker
    ? `${issue.worker.first_name} ${issue.worker.last_name} (${issue.worker.email})`
    : 'Routed to Admin / Unassigned';

  const subject = `[DCP ${levelLabel} Escalation] Unresolved Complaint: ${issue.title}`;
  const text = [
    `Attention ${levelLabel} Authority,`,
    '',
    `The following complaint has remained unresolved beyond the configured escalation interval and has been escalated to ${levelLabel} review:`,
    `Issue ID: ${issue.id}`,
    `Title: ${issue.title}`,
    `Description: ${issue.desc || 'No description provided'}`,
    `Current Status: ${issue.status}`,
    `Room: ${roomLabel}`,
    `Reported By: ${studentName}`,
    `Current Assignment: ${workerInfo}`,
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>${escapeHtml(levelLabel)} Escalation Notice</h2>
      <p>The following complaint remains unresolved beyond the configured escalation duration:</p>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issue.id)}</li>
        <li><strong>Title:</strong> ${escapeHtml(issue.title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(issue.desc || 'No description provided')}</li>
        <li><strong>Status:</strong> ${escapeHtml(issue.status)}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Reported By:</strong> ${escapeHtml(studentName)}</li>
        <li><strong>Current Assignment:</strong> ${escapeHtml(workerInfo)}</li>
      </ul>
    </div>
  `;

  return sendMail({ to: recipientEmail, subject, text, html });
}
