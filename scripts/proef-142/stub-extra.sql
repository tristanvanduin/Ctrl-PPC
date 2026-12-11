-- Aanvulling op scripts/proef-137/stub.sql voor de proef van 142: de kolommen van accounts die 142 gebruikt.
alter table accounts add column source text, add column external_id text;
-- De entiteittabellen die de kanaalsync vult, met de primaire sleutel zoals hij live staat (11 december 2026, uit
-- pg_constraint): het id van het platform alleen. Alleen de kolommen die de proef nodig heeft.
create table linkedin_campaign_groups (group_urn text primary key, client_id text not null, name text);
create table linkedin_campaigns (campaign_urn text primary key, client_id text not null, name text);
create table linkedin_creatives (creative_urn text primary key, client_id text not null, format text);
create table linkedin_lead_forms (form_urn text primary key, client_id text not null, name text);
create table meta_campaigns (campaign_id text primary key, client_id text not null, name text);
create table meta_adsets (adset_id text primary key, client_id text not null, name text);
create table meta_ads (ad_id text primary key, client_id text not null, name text);
create table meta_creatives (creative_id text primary key, client_id text not null, title text);
create table meta_creative_visual_features (creative_id text not null, asset_key text not null, client_id text not null, style text, primary key (creative_id, asset_key));
create table microsoft_campaigns (campaign_id text primary key, client_id text not null, name text);
create table microsoft_adgroups (adgroup_id text primary key, client_id text not null, name text);
