import {
  processInboundBankEmail,
  type InboundAttachment
} from "@/lib/email/inbound-bank-case";
import { queueTicketOpenedEmail } from "@/lib/email/outbound-events";
import { sendSlackChannelMessage } from "@/lib/notifications/slack";
import { ticketOpenedSlackMessage } from "@/lib/notifications/ticket-messages";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";

export type PostmarkInboundWebhookPayload = {
  From: string;
  FromFull: {
    Email: string;
    Name: string;
  };
  To: string;
  ToFull: Array<{
    Email: string;
    Name: string;
  }>;
  Cc: string;
  CcFull: Array<{
    Email: string;
    Name: string;
  }>;
  Subject: string;
  Date: string;
  MailboxHash: string;
  TextBody: string;
  HtmlBody: string;
  MessageID: string;
  MessageStream: string;
  Headers?: Array<{ Name: string; Value: string }>;
  Attachments?: InboundAttachment[];
};

export async function processInboundTicket(
  payload: PostmarkInboundWebhookPayload,
  provider: "postmark" | "google_apps_script",
  mailboxThreadId?: string
) {
  const emailId = payload.MessageID;
  const inReplyTo = mailboxThreadId ?? payload.Headers?.find(h => h.Name.toLowerCase() === "in-reply-to")?.Value ?? null;
  const threadId = mailboxThreadId ?? inReplyTo ?? payload.MessageID;
  const subject = payload.Subject || "Email support request";
  const body = payload.TextBody || stripHtml(payload.HtmlBody);
  const dateStr = payload.Date;
  const receivedAt = parseDate(dateStr);
  const replyToHeader = payload.Headers?.find(
    (h) => h.Name.toLowerCase() === "reply-to"
  )?.Value;
  const replyToEmail = replyToHeader ? extractEmail(replyToHeader) : null;
  const replyToName = replyToHeader ? extractName(replyToHeader) : null;

  const rawFrom = payload.FromFull?.Email ?? payload.From;
  const isForwardedFrom =
    replyToEmail &&
    replyToEmail.toLowerCase() !== rawFrom.toLowerCase();

  const sender = {
    email: isForwardedFrom ? replyToEmail : rawFrom,
    name: isForwardedFrom
      ? (replyToName ?? payload.FromFull?.Name ?? null)
      : (payload.FromFull?.Name ?? null)
  };

  // Emails from listed partner banks become Bank Cases, not tickets.
  if (emailId && sender.email) {
    const bankResponse = await processInboundBankEmail({
      provider,
      messageId: emailId,
      threadId,
      senderEmail: sender.email,
      senderName: sender.name,
      to: payload.To ?? "",
      subject: payload.Subject || "",
      bodyText: body,
      bodyHtml: payload.HtmlBody || null,
      receivedAt,
      headers: payload.Headers ?? [],
      attachments: payload.Attachments ?? [],
      rawPayload: payload
    });
    if (bankResponse) return bankResponse;
  }

  if (!emailId || !sender.email || !body) {
    return NextResponse.json(
      { error: "From, MessageID, and TextBody are required" },
      { status: 400 }
    );
  }

  // Ignore automated/internal mail — return 200 so Postmark doesn't retry
  if (shouldIgnoreEmail(payload, sender.email)) {
    return NextResponse.json({ ignored: true, reason: "automated or internal email" });
  }

  const supabase = createSupabaseAdminClient();

  type ExistingTicket = {
    ticket_id: string;
    subject: string;
    customer_email: string | null;
    customer_name: string | null;
    customer_notified_at: string | null;
    inbound_email_thread_id: string | null;
  };

  // Check for exact duplicate (same MessageID)
  const { data: duplicateTicket } = await supabase
    .from("tickets")
    .select("ticket_id, subject, customer_email, customer_name, customer_notified_at, inbound_email_thread_id")
    .eq("inbound_email_message_id", emailId)
    .maybeSingle<ExistingTicket>();

  if (duplicateTicket) {
    if (!duplicateTicket.customer_notified_at) {
      await queueTicketOpenedEmail({
        customerEmail: duplicateTicket.customer_email,
        customerName: duplicateTicket.customer_name,
        gmailThreadId: duplicateTicket.inbound_email_thread_id,
        subject: duplicateTicket.subject,
        supabase,
        ticketId: duplicateTicket.ticket_id
      });
    }

    return NextResponse.json({
      duplicate: true,
      ticketId: duplicateTicket.ticket_id
    });
  }

  // A thread match only counts when this sender owns an open ticket. A reply
  // to an older closed thread must still find another open ticket for them.
  const { data: threadTicket } = inReplyTo
    ? await supabase
        .from("tickets")
        .select("ticket_id, subject, customer_email, customer_name, customer_notified_at, inbound_email_thread_id")
        .eq("inbound_email_thread_id", inReplyTo)
        .eq("status", "Open")
        .ilike("customer_email", sender.email)
        .maybeSingle<ExistingTicket>()
    : { data: null };

  // Every other email from this sender goes to their newest open ticket,
  // regardless of subject or Gmail thread. No second ticket is created.
  const { data: openTicketForSender } = !threadTicket
    ? await supabase
        .from("tickets")
        .select("ticket_id, subject, customer_email, customer_name, customer_notified_at, inbound_email_thread_id")
        .eq("status", "Open")
        .ilike("customer_email", sender.email)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<ExistingTicket>()
    : { data: null };

  const existingOpenTicket = threadTicket ?? openTicketForSender;

  if (existingOpenTicket) {
    // Log the email so it's visible in the audit trail without opening a
    // duplicate ticket.
    await supabase.from("inbound_email_events").insert({
      provider,
      provider_message_id: emailId,
      provider_thread_id: threadId,
      sender_email: sender.email,
      sender_name: sender.name,
      subject,
      body_text: body,
      received_at: receivedAt.toISOString(),
      raw_payload: payload,
      processing_status: "Processed",
      ticket_id: existingOpenTicket.ticket_id
    });

    return NextResponse.json({
      reply: true,
      ticketId: existingOpenTicket.ticket_id
    });
  }

  const { data: business } = await supabase
    .from("businesses")
    .select("business_id, business_name")
    .ilike("email", sender.email)
    .maybeSingle<{ business_id: string; business_name: string }>();

  if (!business) {
    const { error: ignoredEventError } = await supabase.from("inbound_email_events").insert({
      provider,
      provider_message_id: emailId,
      provider_thread_id: threadId,
      sender_email: sender.email,
      sender_name: sender.name,
      subject,
      body_text: body,
      received_at: receivedAt.toISOString(),
      raw_payload: payload,
      processing_status: "Processed",
      error_message: "Sender email is not linked to a registered business; ticket not created."
    });

    if (ignoredEventError && !ignoredEventError.message.includes("duplicate key")) {
      return NextResponse.json({ error: ignoredEventError.message }, { status: 500 });
    }

    return NextResponse.json({
      ignored: true,
      reason: "sender email is not linked to a registered business"
    });
  }

  const { error: eventError } = await supabase.from("inbound_email_events").insert({
    provider,
    provider_message_id: emailId,
    provider_thread_id: threadId,
    sender_email: sender.email,
    sender_name: sender.name,
    subject,
    body_text: body,
    received_at: receivedAt.toISOString(),
    raw_payload: payload,
    processing_status: "Processing"
  });

  if (eventError && !eventError.message.includes("duplicate key")) {
    return NextResponse.json({ error: eventError.message }, { status: 500 });
  }

  const { data: createdTicket, error: ticketError } = await supabase
    .from("tickets")
    .insert({
      business_id: business?.business_id ?? null,
      reported_by: sender.name,
      channel_received: "Email",
      issue_category: "Inquiry",
      sub_category: null,
      subject,
      issue_description: body,
      interaction_mode: "Inbound",
      account_status: "Active",
      priority: "Medium",
      assigned_to: null,
      status: "Open",
      source: "Email",
      customer_email: sender.email,
      customer_name: sender.name,
      inbound_email_body: body,
      inbound_email_message_id: emailId,
      inbound_email_thread_id: threadId,
      date_raised: receivedAt.toISOString()
    })
    .select("ticket_id")
    .single<{ ticket_id: string }>();

  if (ticketError) {
    await markInboundEvent(supabase, emailId, {
      processing_status: "Failed",
      error_message: ticketError.message
    });

    return NextResponse.json({ error: ticketError.message }, { status: 500 });
  }

  const queuedCustomerReply = await queueTicketOpenedEmail({
    customerEmail: sender.email,
    customerName: sender.name,
    gmailThreadId: threadId,
    subject,
    supabase,
    ticketId: createdTicket.ticket_id
  });

  await markInboundEvent(supabase, emailId, {
    ticket_id: createdTicket.ticket_id,
    matched_business_id: business.business_id,
    processing_status: "Processed",
    error_message: null
  });

  await notifySlackForInboundTicket({
    supabase,
    ticketId: createdTicket.ticket_id
  });

  return NextResponse.json(
    {
      ticketId: createdTicket.ticket_id,
      matchedBusinessId: business.business_id,
      queuedCustomerReply
    },
    { status: 201 }
  );
}

async function notifySlackForInboundTicket({
  supabase,
  ticketId
}: {
  supabase: ReturnType<typeof createSupabaseAdminClient>;
  ticketId: string;
}) {
  const token = process.env.SLACK_BOT_TOKEN;
  const channelId = process.env.SLACK_CRM_TICKETS_CHANNEL_ID;

  try {
    if (!token || !channelId) {
      return;
    }

    const { data: ticket } = await supabase
      .from("tickets")
      .select("ticket_id, subject, issue_description, business_id, issue_category, sub_category, priority, status, assigned_to, sla_deadline, customer_email, slack_channel_id, slack_thread_ts")
      .eq("ticket_id", ticketId)
      .maybeSingle<{
        ticket_id: string;
        subject: string;
        issue_description: string;
        business_id: string | null;
        issue_category: string;
        sub_category: string | null;
        priority: string;
        status: string;
        assigned_to: string | null;
        sla_deadline: string | null;
        customer_email: string | null;
        slack_channel_id: string | null;
        slack_thread_ts: string | null;
      }>();

    if (!ticket || (ticket.slack_channel_id && ticket.slack_thread_ts)) {
      return;
    }

    const { data: business } = ticket.business_id
      ? await supabase
          .from("businesses")
          .select("business_name, owner_name")
          .eq("business_id", ticket.business_id)
          .maybeSingle<{ business_name: string; owner_name: string | null }>()
      : { data: null };

    const message = `${ticketOpenedSlackMessage({
      assignedTo: ticket.assigned_to ?? "Unassigned",
      businessName: business?.business_name ?? "Unmatched email",
      businessOwner: business?.owner_name,
      description: ticket.issue_description,
      category: ticket.issue_category,
      priority: ticket.priority,
      sla: ticket.sla_deadline,
      subCategory: ticket.sub_category,
      subject: ticket.subject,
      ticketId: ticket.ticket_id
    })}\nFrom: ${ticket.customer_email ?? "Unknown"}`;

    const posted = await sendSlackChannelMessage({
      channelId,
      message,
      module: "Tickets",
      recordId: ticket.ticket_id,
      token
    });

    await supabase
      .from("tickets")
      .update({
        slack_channel_id: posted.channelId,
        slack_thread_ts: posted.ts
      })
      .eq("ticket_id", ticket.ticket_id);
  } catch {
  }
}

function parseDate(value: unknown) {
  const parsed = new Date(String(value ?? ""));
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function stripHtml(value: unknown) {
  return String(value ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .trim();
}

function extractEmail(value: string) {
  const match = value.match(/<([^>]+)>/);
  return match ? match[1].trim() : value.trim();
}

function extractName(value: string) {
  const match = value.match(/^([^<]+)<[^>]+>/);
  return match ? match[1].trim().replace(/^"|"$/g, "") : null;
}

function shouldIgnoreEmail(
  payload: PostmarkInboundWebhookPayload,
  senderEmail: string
): boolean {
  const headers = payload.Headers ?? [];
  const header = (name: string) =>
    headers.find((h) => h.Name.toLowerCase() === name.toLowerCase())?.Value ?? "";

  const autoSubmitted = header("Auto-Submitted").toLowerCase();
  const precedence = header("Precedence").toLowerCase();
  const xAutoreply = header("X-Autoreply").toLowerCase();
  const xAutoResponseSuppress = header("X-Auto-Response-Suppress").toLowerCase();
  const listId = header("List-Id");
  const listUnsubscribe = header("List-Unsubscribe");
  const contentType = header("Content-Type").toLowerCase();
  const subject = (payload.Subject ?? "").toLowerCase().trim();
  const from = senderEmail.toLowerCase();

  // Auto-submitted header (calendar invites, OOO, delivery reports)
  if (autoSubmitted && autoSubmitted !== "no") return true;

  // Autoreply / OOO headers
  if (xAutoreply === "yes") return true;
  if (xAutoResponseSuppress) return true;

  // Mailing lists / newsletters / bulk mail
  if (listId || listUnsubscribe) return true;
  if (["bulk", "list", "junk"].includes(precedence)) return true;

  // Delivery receipts and bounce reports
  if (contentType.includes("multipart/report")) return true;

  // OOO / automatic reply subjects
  if (
    /^(out of office|automatic reply|auto:|autoreply:|away:|vacation:|i am out|i'm out)/i.test(
      subject
    )
  )
    return true;

  // No-reply / mailer-daemon sender addresses
  if (/no.?reply|do.not.reply|mailer.?daemon|postmaster|bounce/i.test(from))
    return true;

  // Internal payscribe staff emails
  if (from.endsWith("@payscribe.co")) return true;

  // Explicitly ignored email addresses
  const ignoredEmails = [
    "gemini-notes@google.com",
    "support@npmjs.com"
  ];
  if (ignoredEmails.includes(from)) return true;

  // Known social / notification domains
  const notificationDomains = [
    "facebookmail.com",
    "notifications.linkedin.com",
    "twitter.com",
    "instagram.com",
    "github.com",
    "atlassian.com",
    "slack.com",
    "notifications.google.com",
    "calendar.google.com"
  ];
  if (notificationDomains.some((d) => from.endsWith(`@${d}`) || from.endsWith(`.${d}`)))
    return true;

  // Transactional billing / receipt senders (not support requests)
  if (/^(receipts?|invoices?|billing|payments?|statements?)@/i.test(from)) return true;

  return false;
}

async function markInboundEvent(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  providerMessageId: string,
  values: Record<string, string | null>
) {
  await supabase
    .from("inbound_email_events")
    .update(values)
    .eq("provider_message_id", providerMessageId);
}
