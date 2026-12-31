import { useEffect, useRef, useState } from 'react';
import type { Bill } from '../../api/types';
import { formatINR } from '../../utils/currency';
import { downloadInvoicePdf } from '../../utils/invoicePdf';
import { paymentMethodLabel } from '../../utils/status';
import { Button } from '../ui/Button';
import { IconCheck, IconPrinter } from '../ui/Icons';

export interface PrintableReceiptMeta {
  transactionId?: string;
  method?: string;
  tableNumber?: number;
  handledBy?: string | null;
}

interface BillPrinterModalProps {
  open: boolean;
  bill: Bill | null;
  meta?: PrintableReceiptMeta;
  autoDownload?: boolean;
  onClose: () => void;
}

export function BillPrinterModal({
  open,
  bill,
  meta,
  autoDownload = true,
  onClose,
}: BillPrinterModalProps) {
  const [downloadedFor, setDownloadedFor] = useState<string | null>(null);
  const autoDownloadedFor = useRef<string | null>(null);
  const downloaded = Boolean(bill && downloadedFor === bill.orderId);

  useEffect(() => {
    if (!open || !bill) {
      autoDownloadedFor.current = null;
      return;
    }

    if (autoDownload && autoDownloadedFor.current !== bill.orderId) {
      const orderId = bill.orderId;
      autoDownloadedFor.current = orderId;
      const timer = setTimeout(() => {
        void downloadInvoicePdf(bill, meta).then(() => setDownloadedFor(orderId));
      }, 4500);
      return () => clearTimeout(timer);
    }
  }, [open, bill, meta, autoDownload]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !bill) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadAgain = () => {
    void downloadInvoicePdf(bill, meta).then(() => setDownloadedFor(bill.orderId));
  };

  return (
    <div className="printer-overlay" role="dialog" aria-modal="true" aria-label={`Printing invoice ${bill.orderId}`}>
      <div className="printer-overlay__backdrop" onClick={onClose} aria-hidden="true" />
      <div className="printer-stage">
        <div className="printer-head">
          <div className="printer-lid">
            <div className="printer-vents" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </div>
            <div className="printer-controls" aria-hidden="true">
              <span className="printer-hw-btn">FEED</span>
              <span className="printer-hw-btn printer-hw-btn--power" />
            </div>
          </div>
          <div className="printer-body">
            <span className={`printer-led ${downloaded ? 'printer-led--ready' : ''}`} aria-hidden="true" />
            <span className="printer-brand">RESTAURANT OS · TM-88</span>
            <span className="printer-status">{downloaded ? 'COPY SAVED' : 'PRINTING…'}</span>
          </div>
          <div className="printer-slot" aria-hidden="true">
            <span className="printer-blade" />
          </div>
        </div>

        <div className="printer-chute">
          <article className="printer-paper" key={bill.orderId}>
            <div className="printer-paper__brand">Restaurant OS</div>
            <div className="printer-paper__sub">Tax Invoice</div>

            <div className="printer-paper__meta">
              <div>
                <span>Order</span>
                <strong>{bill.orderId}</strong>
              </div>
              {meta?.tableNumber !== undefined && (
                <div>
                  <span>Table</span>
                  <strong>#{meta.tableNumber}</strong>
                </div>
              )}
              {meta?.transactionId && (
                <div>
                  <span>Txn ID</span>
                  <strong>{meta.transactionId}</strong>
                </div>
              )}
              {meta?.method && (
                <div>
                  <span>Method</span>
                  <strong>{paymentMethodLabel(meta.method)}</strong>
                </div>
              )}
              {meta?.handledBy && (
                <div>
                  <span>Handled by</span>
                  <strong>{meta.handledBy}</strong>
                </div>
              )}
            </div>

            <ul className="printer-paper__items">
              {bill.items.map((line, idx) => (
                <li key={`${line.foodItem.id ?? idx}-${line.foodItem.name}`}>
                  <span>
                    {line.foodItem.name} <em>× {line.quantity}</em>
                  </span>
                  <strong>{formatINR(line.subtotal)}</strong>
                </li>
              ))}
            </ul>

            <div className="printer-paper__totals">
              <div>
                <span>Subtotal</span>
                <span>{formatINR(bill.subtotal)}</span>
              </div>
              <div>
                <span>GST (5%)</span>
                <span>{formatINR(bill.gst)}</span>
              </div>
              <div>
                <span>Discount</span>
                <span>{formatINR(bill.discount)}</span>
              </div>
              <div className="printer-paper__grand">
                <span>Total</span>
                <span>{formatINR(bill.finalTotal)}</span>
              </div>
            </div>

            <div className="printer-paper__footer">
              {downloaded && (
                <span className="printer-paper__saved">
                  <IconCheck width={12} height={12} /> PDF downloaded (invoice_{bill.orderId}.pdf)
                </span>
              )}
              <span>Thank you for dining with us.</span>
            </div>
          </article>
        </div>

        <div className="printer-actions">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button variant="secondary" onClick={handleDownloadAgain}>
            Download PDF
          </Button>
          <Button variant="primary" onClick={handlePrint}>
            <IconPrinter width={15} height={15} />
            Print
          </Button>
        </div>
      </div>
    </div>
  );
}
