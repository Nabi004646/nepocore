alter table public.nepocore_payout_options drop constraint nepocore_payout_options_method_check;
alter table public.nepocore_payout_options add constraint nepocore_payout_options_method_check check(method in ('esewa','khalti','bank') and (method <> 'khalti' or country='NP'));
do $$
declare definition text;
begin
  select pg_get_functiondef('public.nepocore_request_withdrawal(uuid,integer,text,text,text,text,uuid)'::regprocedure) into definition;
  if strpos(definition, 'length(p_cipher)>4096') = 0 then raise exception 'Unexpected withdrawal payload limit'; end if;
  execute replace(definition,'length(p_cipher)>4096','length(p_cipher)>480000');
end $$;
