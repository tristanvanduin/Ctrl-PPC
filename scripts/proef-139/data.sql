-- De gegevens voor de proef van migratie 139: drie bureaus, elf gebruikers met één bureau (of geen), en twee
-- gedeactiveerde beheerders (gebande en verwijderd) op eigen domeinen.
insert into agencies (id, slug, name) values
 ('a0000000-0000-0000-0000-00000000000a','a','Bureau A'),
 ('b0000000-0000-0000-0000-00000000000b','b','Bureau B'),
 ('c0000000-0000-0000-0000-00000000000c','c','Bureau C');
insert into accounts (client_id, agency_id) values
 ('cA1','a0000000-0000-0000-0000-00000000000a'),('cA2','a0000000-0000-0000-0000-00000000000a'),
 ('cB1','b0000000-0000-0000-0000-00000000000b'),('cB2','b0000000-0000-0000-0000-00000000000b'),
 ('cC1','c0000000-0000-0000-0000-00000000000c');
insert into code_rood select client_id, 'rood '||client_id from accounts;
-- gebruikers: 1x adminA, 2x adminB, 3x viewerA, 4x pmA, 5x mix(admin A, viewer B), 6x mix2 (viewer globaal, admin in C),
-- 7x platform, 8x collega in A en B (pm), 9x zonder bureau (viewer), aa specialist legacy in A, bb onbevestigde admin C
insert into auth.users (id, email, email_confirmed_at) values
 ('10000000-0000-0000-0000-000000000001','admin@bureau-a.nl',now()),
 ('20000000-0000-0000-0000-000000000002','admin@bureau-b.nl',now()),
 ('30000000-0000-0000-0000-000000000003','kijker@klant.nl',now()),
 ('40000000-0000-0000-0000-000000000004','pm@bureau-a.nl',now()),
 ('50000000-0000-0000-0000-000000000005','mix@bureau-a.nl',now()),
 ('60000000-0000-0000-0000-000000000006','baas@bureau-c.nl',now()),
 ('70000000-0000-0000-0000-000000000007','plat@bureau-p.nl',now()),
 ('80000000-0000-0000-0000-000000000008','collega@bureau-a.nl',now()),
 ('90000000-0000-0000-0000-000000000009','los@x.nl',now()),
 ('aa000000-0000-0000-0000-0000000000aa','spec@bureau-a.nl',now()),
 ('bb000000-0000-0000-0000-0000000000bb','nep@bureau-d.nl',null);
insert into user_roles values
 ('10000000-0000-0000-0000-000000000001','admin'),('20000000-0000-0000-0000-000000000002','admin'),
 ('30000000-0000-0000-0000-000000000003','viewer'),('40000000-0000-0000-0000-000000000004','performance_marketeer'),
 ('50000000-0000-0000-0000-000000000005','admin'),('60000000-0000-0000-0000-000000000006','viewer'),
 ('70000000-0000-0000-0000-000000000007','admin'),('80000000-0000-0000-0000-000000000008','performance_marketeer'),
 ('90000000-0000-0000-0000-000000000009','viewer'),('aa000000-0000-0000-0000-0000000000aa','specialist'),
 ('bb000000-0000-0000-0000-0000000000bb','admin');
insert into user_agencies (user_id, agency_id, created_at) values
 ('10000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-00000000000a', now()-interval '9 day'),
 ('20000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-00000000000b', now()-interval '9 day'),
 ('30000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-00000000000a', now()-interval '9 day'),
 ('40000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-00000000000a', now()-interval '9 day'),
 ('50000000-0000-0000-0000-000000000005','a0000000-0000-0000-0000-00000000000a', now()-interval '9 day'),
 ('70000000-0000-0000-0000-000000000007','a0000000-0000-0000-0000-00000000000a', now()-interval '9 day'),
 ('80000000-0000-0000-0000-000000000008','a0000000-0000-0000-0000-00000000000a', now()-interval '9 day'),
 ('aa000000-0000-0000-0000-0000000000aa','a0000000-0000-0000-0000-00000000000a', now()-interval '9 day'),
 ('bb000000-0000-0000-0000-0000000000bb','c0000000-0000-0000-0000-00000000000c', now()-interval '9 day');
insert into user_clients values
 ('30000000-0000-0000-0000-000000000003','cA1'),('30000000-0000-0000-0000-000000000003','cB1'),
 ('50000000-0000-0000-0000-000000000005','cB1'),('80000000-0000-0000-0000-000000000008','cB2'),
 ('80000000-0000-0000-0000-000000000008','cA2'),('90000000-0000-0000-0000-000000000009','cA1');
insert into platform_beheerders values ('70000000-0000-0000-0000-000000000007','platformbeheer');
-- Bureau E: de enige beheerder is gedeactiveerd (Beheer zet een ban van 100 jaar). Bureau F: de enige beheerder is
-- verwijderd (deleted_at). Beide domeinen horen geen "Hoor je bij ...?" meer te geven (tweede controle, 10 december 2026).
insert into agencies (id, slug, name) values
 ('e0000000-0000-0000-0000-00000000000e','e','Bureau E'),
 ('f0000000-0000-0000-0000-00000000000f','f','Bureau F');
insert into auth.users (id, email, email_confirmed_at, banned_until, deleted_at) values
 ('cc000000-0000-0000-0000-0000000000cc','weg@bureau-e.nl', now(), now() + interval '876000 hours', null),
 ('dd000000-0000-0000-0000-0000000000dd','weg@bureau-f.nl', now(), null, now()),
 ('ee000000-0000-0000-0000-0000000000ee','terug@bureau-g.nl', now(), now() - interval '1 day', null);
insert into agencies (id, slug, name) values ('00000000-0000-0000-0000-00000000000f','g','Bureau G');
insert into user_roles values ('cc000000-0000-0000-0000-0000000000cc','admin'),('dd000000-0000-0000-0000-0000000000dd','admin'),('ee000000-0000-0000-0000-0000000000ee','admin');
insert into user_agencies (user_id, agency_id) values
 ('cc000000-0000-0000-0000-0000000000cc','e0000000-0000-0000-0000-00000000000e'),
 ('dd000000-0000-0000-0000-0000000000dd','f0000000-0000-0000-0000-00000000000f'),
 ('ee000000-0000-0000-0000-0000000000ee','00000000-0000-0000-0000-00000000000f');
