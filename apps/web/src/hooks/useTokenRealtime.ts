import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { getSupabaseClient } from '@/lib/supabase';
import type { PlanTier, TokenTransaction } from '@/data/billingConfig';

interface UseTokenRealtimeOptions {
  userId: string | null;
  onBalanceUpdate: (update: { creditsRemaining?: number; tier?: PlanTier }) => void;
  onTransactionInsert: (tx: TokenTransaction) => void;
}

/**
 * Subscribes to live Postgres updates on `public.profiles` and `public.credit_transactions`
 * so the studio token balance pill and ledger update automatically across deductions,
 * top-ups, and Modal failure refunds.
 */
export function useTokenRealtime({
  userId,
  onBalanceUpdate,
  onTransactionInsert,
}: UseTokenRealtimeOptions) {
  const onBalanceRef = useRef(onBalanceUpdate);
  const onTxRef = useRef(onTransactionInsert);

  useEffect(() => {
    onBalanceRef.current = onBalanceUpdate;
  }, [onBalanceUpdate]);

  useEffect(() => {
    onTxRef.current = onTransactionInsert;
  }, [onTransactionInsert]);

  useEffect(() => {
    if (!userId) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`wonder-tokens-${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as {
            credits_remaining?: number;
            tier?: PlanTier;
          };
          onBalanceRef.current({
            creditsRemaining:
              typeof row.credits_remaining === 'number'
                ? row.credits_remaining
                : undefined,
            tier: row.tier,
          });
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'credit_transactions',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as {
            id: string;
            amount: number;
            type: TokenTransaction['type'];
            reason: string;
            created_at: string;
          };
          const tx: TokenTransaction = {
            id: row.id,
            amount: row.amount,
            type: row.type,
            reason: row.reason,
            createdAt: new Date(row.created_at).toLocaleDateString(),
          };
          onTxRef.current(tx);
          if (row.type === 'refund') {
            toast.success(`+${row.amount} tokens refunded`, {
              description: row.reason,
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);
}
