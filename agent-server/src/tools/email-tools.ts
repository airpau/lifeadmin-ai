import { errorMessage } from '../lib/errors';
import { defineTool, type ToolDef } from './definition';
import { Resend } from 'resend';
import { config } from '../config';

let _resend: Resend;
function getResend() {
  if (!_resend) _resend = new Resend(config.RESEND_API_KEY);
  return _resend;
}

const sendReportEmail = defineTool({
  name: 'send_report_email',
  description: 'Send a formatted report email to the founder (hello@paybacker.co.uk). Use this to deliver your analysis, recommendations, and alerts.',
  schema: {
    type: 'object',
    properties: {
      subject: { type: 'string', description: 'Email subject line' },
      title: { type: 'string', description: 'Report title' },
      content: { type: 'string', description: 'Main report body (supports HTML)' },
      recommendations: { type: 'array', items: { type: 'string' }, default: [], description: 'List of recommendations' },
      priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },
    },
    required: ['subject', 'title', 'content'],
  },
  handler: async (args) => {
    const resend = getResend();
    const priorityPrefix: Record<string, string> = { low: '', medium: '', high: '[HIGH] ', urgent: '[URGENT] ' };
    const recs = args.recommendations || [];
    const recsHtml = recs.length > 0
      ? `<div style="background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:20px;margin-top:20px;">
           <div style="color:#f59e0b;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:12px;">Recommendations</div>
           ${recs.map((r: string) => `<div style="display:flex;gap:8px;margin-bottom:8px;"><span style="color:#f59e0b;">-</span><span style="color:#cbd5e1;font-size:14px;">${r}</span></div>`).join('')}
         </div>`
      : '';

    const priorityBanner = args.priority === 'urgent' ? `
      <div style="background:#ef444422;border:1px solid #ef444444;border-radius:8px;padding:12px;text-align:center;margin-bottom:20px;">
        <span style="color:#ef4444;font-weight:700;font-size:13px;">URGENT - Requires immediate attention</span>
      </div>` : args.priority === 'high' ? `
      <div style="background:#f59e0b22;border:1px solid #f59e0b44;border-radius:8px;padding:12px;text-align:center;margin-bottom:20px;">
        <span style="color:#f59e0b;font-weight:700;font-size:13px;">HIGH PRIORITY</span>
      </div>` : '';

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#020617;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;">
    <div style="background:#0f172a;padding:20px 32px;border-bottom:1px solid #1e293b;">
      <table style="width:100%;border-collapse:collapse;"><tr>
        <td style="font-size:22px;font-weight:800;color:#ffffff;">Pay<span style="color:#f59e0b;">backer</span></td>
        <td style="text-align:right;color:#475569;font-size:12px;">${args.title}</td>
      </tr></table>
    </div>
    <div style="background:linear-gradient(180deg,#0f172a 0%,#1a1f35 100%);padding:32px;">
      ${priorityBanner}
      <h1 style="color:#ffffff;font-size:22px;font-weight:700;margin:0 0 16px;line-height:1.3;">${args.title}</h1>
      <div style="color:#e2e8f0;font-size:14px;line-height:1.8;white-space:pre-wrap;">${args.content}</div>
      ${recsHtml}
    </div>
    <div style="background:#0f172a;padding:20px 32px;border-top:1px solid #1e293b;">
      <table style="width:100%;border-collapse:collapse;"><tr>
        <td style="color:#475569;font-size:11px;">Paybacker LTD - paybacker.co.uk</td>
        <td style="text-align:right;"><a href="https://paybacker.co.uk/dashboard/admin" style="color:#f59e0b;font-size:11px;text-decoration:none;">View Dashboard</a></td>
      </tr></table>
    </div>
  </div>
</body></html>`;

    try {
      await resend.emails.send({
        from: config.FROM_EMAIL,
        to: config.FOUNDER_EMAIL,
        replyTo: config.REPLY_TO,
        subject: `${priorityPrefix[args.priority || 'medium']}${args.subject}`,
        html,
      });
      return `Report email sent to ${config.FOUNDER_EMAIL}`;
    } catch (err) {
      return `Email failed: ${errorMessage(err)}`;
    }
  },
});

const sendUserEmail = defineTool({
  name: 'send_user_email',
  description: 'Send an email to a specific user. Only available to Support Agent and CGO. Use for ticket responses, activation emails, and engagement messages.',
  schema: {
    type: 'object',
    properties: {
      to: { type: 'string', format: 'email', description: 'Recipient email address' },
      subject: { type: 'string', description: 'Email subject' },
      html_body: { type: 'string', description: 'Email HTML body' },
      reply_to: { type: 'string', format: 'email', description: 'Reply-to address' },
    },
    required: ['to', 'subject', 'html_body'],
  },
  handler: async (args) => {
    const resend = getResend();
    try {
      await resend.emails.send({
        from: config.FROM_EMAIL,
        to: args.to,
        replyTo: args.reply_to || config.REPLY_TO,
        subject: args.subject,
        html: args.html_body,
      });
      return `Email sent to ${args.to}`;
    } catch (err) {
      return `Email failed: ${errorMessage(err)}`;
    }
  },
});

export const emailTools: ToolDef[] = [sendReportEmail];
export const userEmailTools: ToolDef[] = [sendReportEmail, sendUserEmail];
