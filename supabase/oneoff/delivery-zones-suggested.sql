-- Optional, 2026-12-03: a SUGGESTED starting list of delivery zones for
-- HOTARU (plans/hotaru-delivery-plan.md, section 9). Eric edits it; nothing
-- here is decided. Run it at most once, in the Supabase SQL Editor, after
-- store-hardening.sql version 7.
--
-- Every row goes in OFF (active = false), so HOTARU offers no delivery
-- until Eric turns zones on, one by one, in admin.html's Entrega tab, where
-- he also changes a fee, a zone, or the order, and deletes what he does not
-- want. A bairro already on the list is left as it is.
--
-- The grouping is by rough road distance from the Paço Alfândega, in Bairro
-- do Recife (a public landmark): Zona 1 up to about 3 km, Zona 2 about 3 to
-- 6 km, Zona 3 about 6 to 9 km. The fees (R$ 8, R$ 12, R$ 18) are
-- placeholders to change.

insert into public.store_delivery_zones (bairro, zone, fee_cents, active, sort_order)
values
	('Recife', 'Zona 1', 800, false, 1),
	('Santo Antônio', 'Zona 1', 800, false, 2),
	('São José', 'Zona 1', 800, false, 3),
	('Boa Vista', 'Zona 1', 800, false, 4),
	('Santo Amaro', 'Zona 1', 800, false, 5),
	('Soledade', 'Zona 1', 800, false, 6),
	('Coelhos', 'Zona 1', 800, false, 7),
	('Cabanga', 'Zona 1', 800, false, 8),
	('Ilha do Leite', 'Zona 1', 800, false, 9),
	('Paissandu', 'Zona 1', 800, false, 10),
	('Derby', 'Zona 2', 1200, false, 11),
	('Graças', 'Zona 2', 1200, false, 12),
	('Espinheiro', 'Zona 2', 1200, false, 13),
	('Aflitos', 'Zona 2', 1200, false, 14),
	('Madalena', 'Zona 2', 1200, false, 15),
	('Torre', 'Zona 2', 1200, false, 16),
	('Ilha do Retiro', 'Zona 2', 1200, false, 17),
	('Encruzilhada', 'Zona 2', 1200, false, 18),
	('Rosarinho', 'Zona 2', 1200, false, 19),
	('Campo Grande', 'Zona 2', 1200, false, 20),
	('Afogados', 'Zona 2', 1200, false, 21),
	('Pina', 'Zona 2', 1200, false, 22),
	('Boa Viagem', 'Zona 3', 1800, false, 23),
	('Imbiribeira', 'Zona 3', 1800, false, 24),
	('Jaqueira', 'Zona 3', 1800, false, 25),
	('Parnamirim', 'Zona 3', 1800, false, 26),
	('Tamarineira', 'Zona 3', 1800, false, 27),
	('Casa Forte', 'Zona 3', 1800, false, 28),
	('Casa Amarela', 'Zona 3', 1800, false, 29),
	('Poço', 'Zona 3', 1800, false, 30),
	('Arruda', 'Zona 3', 1800, false, 31),
	('Cordeiro', 'Zona 3', 1800, false, 32),
	('Zumbi', 'Zona 3', 1800, false, 33)
on conflict (private.bairro_key(bairro)) do nothing;

-- What is on the list now, on or off.
select bairro, zone, fee_cents / 100.0 as fee_brl, active
from public.store_delivery_zones
order by sort_order, bairro;
