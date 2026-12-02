---
name: catalog-search
description: Search, autocomplete, filtering, sorting, and category browsing for the e-library catalog using PostgreSQL full-text search and trigram matching. Use this skill whenever building or changing search endpoints, suggestions, filters, ranking, the books list queries, search indexes, or anything that finds books by title, author, subject, or ISBN.
---

# Catalog Search

Start with PostgreSQL. It is enough for tens of thousands of books. Keep it behind a `SearchService` interface so it can be swapped for Meilisearch or similar later without touching controllers.

## Index
- `books.search_vector` as a generated or trigger-maintained `tsvector`, with weights:
  - A: title, subtitle
  - B: author names
  - C: categories / subjects
  - D: description
- Use the `unaccent` extension and the right language config; keep a `simple` fallback for mixed languages.
- GIN index on `search_vector`; `pg_trgm` GIN index on title and author names.
- Refresh the vector whenever book, author, or category links change (trigger or service hook).

## Endpoints
- `GET /search?q=&category=&format=&language=&yearFrom=&yearTo=&available=&minRating=&sort=&limit=&cursor=`
- `GET /search/suggest?q=` returns up to 8 titles/authors for autocomplete (prefix + trigram similarity, under 100 ms).
- `GET /categories/:slug/books` reuses the same query builder.

## Query behavior
- ISBN: if the query looks like an ISBN (10 or 13 digits after stripping hyphens and spaces), match exactly first.
- Text: `websearch_to_tsquery` for the user's text; rank with `ts_rank_cd`; fall back to trigram similarity when there are few or no results ("did you mean").
- Always filter `deleted_at IS NULL AND status = 'published'`.
- Sorts: relevance (default), newest, rating, popularity. Use stable tie-breakers (`id`) so cursor pagination stays consistent.
- Result card fields only: id, title, authors, cover URL, short description, format, availability, rating. No file info.
- Return facet counts (category, format, language) when requested, and cache them briefly.

## Safety and performance
- Parameterized queries only (`$queryRaw` with tagged templates). Never concatenate user text into SQL.
- Cap query length (200 chars) and limit (50). Rate limit search and suggest.
- Debounce on the client (about 250 ms) and cancel stale requests.
- Include `EXPLAIN ANALYZE` output in the PR when changing the main search query.
- Tests: ranking order sample, ISBN match, accents, typo fallback, unpublished and deleted books never appear.
