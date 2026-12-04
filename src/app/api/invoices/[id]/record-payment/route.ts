// POST /api/invoices/:id/record-payment   (Team Member and up)
//   { paid_amount?, payment_method, payment_reference, payment_notes, paid_at }
//
// Records ONE payment received now and adds it to what was already paid
// (lib/billing/record-payment). A second partial payment no longer
// overwrites the first; overpaying and re-using a UTR are refused.
// Proforma: the tax invoice is created on the first payment and kept in
// step on later payments (never a second tax invoice).
import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { applyPayment } from '@/lib/billing/record-payment';
import { getQuotationSettings } from '@/lib/quotations/settings';
import { allocateDocumentNumber, isDuplicateNumber } from '@/lib/quotations/next-number';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const supabase = ctx.supabase;
    const user = { id: ctx.userId };
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: 'Invalid invoice id' }, { status: 400 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

    // Fetch the target invoice
    const { data: invoice, error: fetchErr } = await supabase
      .from('invoices')
      .select('*, items:invoice_items(*)')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .single();

    if (fetchErr || !invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
    }

    const pay = applyPayment(invoice, {
      amount: body.paid_amount,
      method: body.payment_method,
      reference: body.payment_reference,
      notes: body.payment_notes,
      paidAt: body.paid_at,
    });
    if (!pay.ok) return NextResponse.json({ error: pay.error, code: pay.code }, { status: pay.status });

    const newStatus = pay.status;
    const amountPaid = pay.paidTotal;
    const remainingBalance = pay.balance;
    const paymentMethod = pay.update.payment_method as string;
    const paymentReference = (pay.update.payment_reference as string | null) ?? '';
    const paymentNotes = pay.update.payment_notes as string;
    const paidAt = pay.update.paid_at as string;

    // 1. Add the payment to the invoice. The paid amount we read must still
    //    be current, so two people recording at once can't lose a payment.
    const { data: updatedOriginal, error: updateErr } = await supabase
      .from('invoices')
      .update(pay.update)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .eq('paid_amount', invoice.paid_amount ?? 0)
      .select('*, items:invoice_items(*)')
      .maybeSingle();

    if (updateErr) {
      console.error('[record-payment] update error:', updateErr);
      return NextResponse.json({ error: 'Could not record the payment' }, { status: 500 });
    }
    if (!updatedOriginal) {
      return NextResponse.json(
        { error: 'Someone else changed this invoice just now. Reload and try again.', code: 'conflict' },
        { status: 409 },
      );
    }

    // 2. If this was a Proforma Invoice, generate the corresponding official Tax Invoice (DF-TI-...)
    let taxInvoice = null;
    // A later payment on a proforma: keep its tax invoice in step instead of
    // issuing another one.
    let existingTi: { id: string } | null = null;
    if (invoice.invoice_type === 'proforma') {
      const { data: tiRows, error: tiLookupErr } = await supabase
        .from('invoices')
        .select('id')
        .eq('source_invoice_id', id)
        .eq('invoice_type', 'tax_invoice')
        .neq('status', 'cancelled')
        .limit(1);
      if (!tiLookupErr && tiRows && tiRows.length > 0) existingTi = tiRows[0] as { id: string };
    }
    if (existingTi) {
      const { data: syncedTi, error: syncErr } = await supabase
        .from('invoices')
        .update({
          status: newStatus,
          paid_amount: amountPaid,
          balance_amount: remainingBalance,
          payment_method: paymentMethod,
          payment_reference: paymentReference || null,
          payment_notes: paymentNotes,
          paid_at: paidAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingTi.id)
        .eq('account_id', ctx.accountId)
        .select()
        .single();
      if (syncErr) console.error('[record-payment] tax invoice update error:', syncErr);
      taxInvoice = syncedTi ?? null;
    } else if (invoice.invoice_type === 'proforma') {
      const settings = await getQuotationSettings(supabase, invoice.account_id);
      const taxInvoiceNumber = await allocateDocumentNumber(supabase, invoice.account_id, 'tax_invoice', settings);

      const taxInvoicePayload: any = {
        account_id: invoice.account_id,
        quotation_id: invoice.quotation_id || null,
        invoice_type: 'tax_invoice',
        invoice_number: taxInvoiceNumber,
        title: `Tax Invoice for ${invoice.client_company || invoice.client_name}`,
        contact_id: invoice.contact_id,
        deal_id: invoice.deal_id,
        conversation_id: invoice.conversation_id,
        created_by_user_id: user.id,
        status: newStatus,
        issue_date: new Date().toISOString().slice(0, 10),
        currency: invoice.currency,

        subtotal: invoice.subtotal,
        discount_type: invoice.discount_type,
        discount_value: invoice.discount_value,
        discount_amount: invoice.discount_amount,
        tax_type: invoice.tax_type,
        tax_rate: invoice.tax_rate,
        tax_amount: invoice.tax_amount,
        total_amount: invoice.total_amount,
        cgst_amount: invoice.cgst_amount ?? 0,
        sgst_amount: invoice.sgst_amount ?? 0,
        igst_amount: invoice.igst_amount ?? 0,
        ledger_adjustments_total: invoice.ledger_adjustments_total ?? 0,
        round_off: invoice.round_off ?? 0,
        firm_id: invoice.firm_id ?? null,
        billed_from: invoice.billed_from ?? null,
        billed_to: invoice.billed_to ?? null,
        place_of_supply: invoice.place_of_supply ?? null,

        paid_amount: amountPaid,
        balance_amount: remainingBalance,
        payment_method: paymentMethod,
        payment_reference: paymentReference,
        payment_notes: paymentNotes,
        paid_at: paidAt,

        client_name: invoice.client_name,
        client_phone: invoice.client_phone,
        client_email: invoice.client_email,
        client_company: invoice.client_company,
        client_address: invoice.client_address,
        client_gstin: invoice.client_gstin,

        company_name: invoice.company_name,
        company_logo_url: invoice.company_logo_url,
        company_address: invoice.company_address,
        company_phone: invoice.company_phone,
        company_email: invoice.company_email,
        company_website: invoice.company_website,
        gstin: invoice.gstin,
        pan: invoice.pan,
        signature_url: invoice.signature_url,
        stamp_url: invoice.stamp_url,

        bank_name: invoice.bank_name,
        bank_account_no: invoice.bank_account_no,
        bank_ifsc: invoice.bank_ifsc,
        bank_beneficiary_name: invoice.bank_beneficiary_name,
        upi_id: invoice.upi_id,
        upi_qr_url: invoice.upi_qr_url,

        notes: invoice.notes,
        terms: invoice.terms,
        custom_message: invoice.custom_message,
        public_token: randomBytes(16).toString('hex'),
      };

      // Link the tax invoice to this proforma (migration 074) so it can be
      // moved back later. Retry without the link if 074 isn't applied yet.
      let { data: newTi, error: tiErr } = await supabase
        .from('invoices')
        .insert({ ...taxInvoicePayload, source_invoice_id: invoice.id })
        .select()
        .single();
      if (tiErr && (tiErr.code === 'PGRST204' || tiErr.code === '42703')) {
        ({ data: newTi, error: tiErr } = await supabase
          .from('invoices')
          .insert(taxInvoicePayload)
          .select()
          .single());
      }
      for (let attempt = 0; attempt < 3 && isDuplicateNumber(tiErr); attempt++) {
        taxInvoicePayload.invoice_number = await allocateDocumentNumber(supabase, invoice.account_id, 'tax_invoice', settings);
        ({ data: newTi, error: tiErr } = await supabase
          .from('invoices')
          .insert({ ...taxInvoicePayload, source_invoice_id: invoice.id })
          .select()
          .single());
      }
      if (tiErr) console.error('[record-payment] tax invoice insert error:', tiErr);

      if (!tiErr && newTi) {
        taxInvoice = newTi;
        // Copy items
        if (Array.isArray(invoice.items) && invoice.items.length > 0) {
          const tiItems = invoice.items.map((it: any) => ({
            invoice_id: newTi.id,
            position: it.position,
            title: it.title,
            description: it.description,
            quantity: it.quantity,
            unit_price: it.unit_price,
            tax_rate: it.tax_rate,
            total: it.total,
            particular_id: it.particular_id ?? null,
            service_name: it.service_name ?? null,
            sac_code: it.sac_code ?? null,
            discount_value: it.discount_value ?? 0,
            discount_type: it.discount_type ?? 'INR',
            gst_rate: it.gst_rate ?? it.tax_rate ?? 0,
            taxable_amount: it.taxable_amount ?? it.total ?? null,
            tax_amount: it.tax_amount ?? null,
            line_total: it.line_total ?? null,
            linked_task_ids: it.linked_task_ids ?? [],
          }));
          await supabase.from('invoice_items').insert(tiItems);
        }
        // Ledger lines (totals already include them).
        const { data: led } = await supabase
          .from('invoice_ledger_lines')
          .select('ledger_id, ledger_name, amount, position')
          .eq('invoice_id', invoice.id);
        if (led?.length) {
          const { error: ledErr } = await supabase
            .from('invoice_ledger_lines')
            .insert(led.map((l: any) => ({ ...l, invoice_id: newTi.id })));
          if (ledErr) console.warn('[record-payment] ledger lines not copied:', ledErr.message);
        }
      }
    }

    return NextResponse.json({
      success: true,
      proformaInvoice: updatedOriginal,
      taxInvoice: taxInvoice || updatedOriginal,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
