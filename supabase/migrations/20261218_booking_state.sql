-- booking_state: owner can end/reopen the morning-study booking. RLS on, no policies: service role only.
CREATE TABLE IF NOT EXISTS public.booking_state (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  closed boolean NOT NULL DEFAULT false,
  closed_at timestamptz,
  closed_by bigint
);
INSERT INTO public.booking_state (id) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE public.booking_state ENABLE ROW LEVEL SECURITY;

-- Closed check raises (never a new status: booking/index.ts would treat unknown statuses as success).
CREATE OR REPLACE FUNCTION public.book_morning_batch(p_tg_id bigint, p_batch text, p_full_name text, p_username text, p_grp text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_existing record;
  v_cnt integer;
BEGIN
  IF p_batch NOT IN ('A', 'B', 'C', 'D') THEN
    RETURN jsonb_build_object('status', 'invalid_batch');
  END IF;

  IF EXISTS (SELECT 1 FROM public.booking_state WHERE id = 1 AND closed) THEN
    RAISE EXCEPTION 'booking_closed';
  END IF;

  PERFORM pg_advisory_xact_lock(p_tg_id);
  PERFORM pg_advisory_xact_lock(hashtext('morning_batch_' || p_batch));

  SELECT batch, allow_change, changed_count
  INTO v_existing
  FROM public.batch_bookings
  WHERE tg_id = p_tg_id;

  IF FOUND THEN
    IF NOT v_existing.allow_change THEN
      RETURN jsonb_build_object('status', 'already_booked', 'batch', v_existing.batch);
    END IF;

    IF v_existing.batch = p_batch THEN
      RETURN jsonb_build_object('status', 'same_batch', 'batch', v_existing.batch);
    END IF;

    SELECT count(*) INTO v_cnt FROM public.batch_bookings WHERE batch = p_batch;
    IF v_cnt >= 38 THEN
      RETURN jsonb_build_object('status', 'full', 'batch', p_batch, 'count', v_cnt);
    END IF;

    UPDATE public.batch_bookings
    SET batch = p_batch,
        full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
        username = COALESCE(NULLIF(trim(p_username), ''), username),
        grp = COALESCE(NULLIF(trim(p_grp), ''), grp),
        allow_change = false,
        changed_count = changed_count + 1,
        created_at = now()
    WHERE tg_id = p_tg_id;

    v_cnt := v_cnt + 1;
    RETURN jsonb_build_object(
      'status', 'changed',
      'old_batch', v_existing.batch,
      'batch', p_batch,
      'count', v_cnt,
      'just_filled', (v_cnt = 38)
    );
  END IF;

  SELECT count(*) INTO v_cnt FROM public.batch_bookings WHERE batch = p_batch;
  IF v_cnt >= 38 THEN
    RETURN jsonb_build_object('status', 'full', 'batch', p_batch, 'count', v_cnt);
  END IF;

  INSERT INTO public.batch_bookings (tg_id, batch, full_name, username, grp)
  VALUES (p_tg_id, p_batch, COALESCE(NULLIF(trim(p_full_name), ''), 'طالب'), p_username, p_grp);

  v_cnt := v_cnt + 1;
  RETURN jsonb_build_object(
    'status', 'ok',
    'batch', p_batch,
    'count', v_cnt,
    'just_filled', (v_cnt = 38)
  );
END;
$function$;
