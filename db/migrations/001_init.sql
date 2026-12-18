-- A SOURCE is one document: a file in a repository, a page, a standard.
-- A PASSAGE is a piece of a source small enough to quote and to search.
-- An answer is only ever made of passages, so everything an answer needs to
-- show where it came from is on the passage row.

create extension if not exists vector;

create table sources (
  id          text primary key check (id ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'),
  title       text not null,
  publisher   text not null,
  url         text not null,
  -- Who may reuse the text, and where that is stated.
  license     text not null,
  -- A fingerprint of the text as fetched. Unchanged text is not chunked or embedded again.
  content_sha text not null,
  fetched_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

create table passages (
  id         bigint generated always as identity primary key,
  source_id  text not null references sources (id) on delete cascade,
  -- Position within the source, from zero.
  position   integer not null,
  -- The headings above the passage, outermost first, joined with " > ".
  heading    text not null default '',
  -- Where in the source's text the passage starts and ends, so a quote can be pointed at exactly.
  start_at   integer not null,
  end_at     integer not null check (end_at > start_at),
  body       text not null check (body <> ''),
  -- Headings count for more than body text when matching words.
  words      tsvector generated always as (
               setweight(to_tsvector('english', heading), 'A') || setweight(to_tsvector('english', body), 'B')
             ) stored,
  -- 384 numbers from the sentence model named in engine/embed.ts. Null until embedded.
  embedding  vector(384),
  unique (source_id, position)
);

create index passages_words_idx on passages using gin (words);
create index passages_embedding_idx on passages using hnsw (embedding vector_cosine_ops);
