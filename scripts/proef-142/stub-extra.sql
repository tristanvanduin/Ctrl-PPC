-- Aanvulling op scripts/proef-137/stub.sql voor de proef van 142: de kolommen van accounts die 142 gebruikt.
alter table accounts add column source text, add column external_id text;
