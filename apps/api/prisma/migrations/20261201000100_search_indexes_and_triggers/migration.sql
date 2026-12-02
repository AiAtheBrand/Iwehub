-- =============================================================================
-- Hand-edited migration for PostgreSQL full-text search (tsvector) and pg_trgm
-- Reason: Prisma schema does not natively express GIN indexes on tsvector /
-- pg_trgm opclasses or cross-table search vector maintenance triggers.
-- Weights per catalog-search skill:
--   A: title, subtitle
--   B: author names
--   C: category / subject names
--   D: description
-- =============================================================================

-- GIN index on books.search_vector for ranked websearch_to_tsquery lookups
CREATE INDEX "books_search_vector_gin_idx"
  ON "books" USING GIN ("search_vector");

-- Trigram GIN indexes on books.title and authors.name for <100ms autocomplete
-- and typo-tolerant "did you mean" fallback
CREATE INDEX "books_title_trgm_gin_idx"
  ON "books" USING GIN ("title" gin_trgm_ops);

CREATE INDEX "authors_name_trgm_gin_idx"
  ON "authors" USING GIN ("name" gin_trgm_ops);

-- Function to compute and store the weighted tsvector for a single book
CREATE OR REPLACE FUNCTION refresh_book_search_vector(target_book_id UUID)
RETURNS VOID AS $$
DECLARE
  v_title TEXT;
  v_subtitle TEXT;
  v_description TEXT;
  v_authors TEXT;
  v_categories TEXT;
BEGIN
  SELECT b.title, COALESCE(b.subtitle, ''), COALESCE(b.description, '')
    INTO v_title, v_subtitle, v_description
    FROM books b
   WHERE b.id = target_book_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(string_agg(a.name, ' '), '')
    INTO v_authors
    FROM book_authors ba
    JOIN authors a ON a.id = ba.author_id
   WHERE ba.book_id = target_book_id;

  SELECT COALESCE(string_agg(c.name, ' '), '')
    INTO v_categories
    FROM book_categories bc
    JOIN categories c ON c.id = bc.category_id
   WHERE bc.book_id = target_book_id;

  UPDATE books
     SET search_vector =
       setweight(to_tsvector('english', unaccent(COALESCE(v_title, '') || ' ' || COALESCE(v_subtitle, ''))), 'A') ||
       setweight(to_tsvector('simple',  unaccent(COALESCE(v_title, '') || ' ' || COALESCE(v_subtitle, ''))), 'A') ||
       setweight(to_tsvector('simple',  unaccent(v_authors)), 'B') ||
       setweight(to_tsvector('english', unaccent(v_categories)), 'C') ||
       setweight(to_tsvector('english', unaccent(v_description)), 'D')
   WHERE id = target_book_id;
END;
$$ LANGUAGE plpgsql;

-- Trigger on books insert/update of text fields
CREATE OR REPLACE FUNCTION trg_books_search_vector_fn()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM refresh_book_search_vector(NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_books_search_vector
AFTER INSERT OR UPDATE OF title, subtitle, description ON books
FOR EACH ROW EXECUTE FUNCTION trg_books_search_vector_fn();

-- Trigger on book_authors insert/update/delete
CREATE OR REPLACE FUNCTION trg_book_links_search_vector_fn()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_book_search_vector(OLD.book_id);
    RETURN OLD;
  ELSE
    PERFORM refresh_book_search_vector(NEW.book_id);
    RETURN NEW;
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_book_authors_search_vector
AFTER INSERT OR UPDATE OR DELETE ON book_authors
FOR EACH ROW EXECUTE FUNCTION trg_book_links_search_vector_fn();

CREATE TRIGGER trg_book_categories_search_vector
AFTER INSERT OR UPDATE OR DELETE ON book_categories
FOR EACH ROW EXECUTE FUNCTION trg_book_links_search_vector_fn();

-- Refresh linked books when an author name or category name changes
CREATE OR REPLACE FUNCTION trg_author_rename_search_vector_fn()
RETURNS TRIGGER AS $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN SELECT book_id FROM book_authors WHERE author_id = NEW.id LOOP
    PERFORM refresh_book_search_vector(rec.book_id);
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_author_rename_search_vector
AFTER UPDATE OF name ON authors
FOR EACH ROW EXECUTE FUNCTION trg_author_rename_search_vector_fn();

CREATE OR REPLACE FUNCTION trg_category_rename_search_vector_fn()
RETURNS TRIGGER AS $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN SELECT book_id FROM book_categories WHERE category_id = NEW.id LOOP
    PERFORM refresh_book_search_vector(rec.book_id);
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_category_rename_search_vector
AFTER UPDATE OF name ON categories
FOR EACH ROW EXECUTE FUNCTION trg_category_rename_search_vector_fn();
