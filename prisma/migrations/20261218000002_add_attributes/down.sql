-- DD-CAT-V2 section 4.4 M3 rollback: reverse order, tables/indexes then enum.
DROP INDEX IF EXISTS "product_attribute_values_attribute_idx";
DROP TABLE IF EXISTS "product_attribute_values";
DROP INDEX IF EXISTS "attribute_values_attributeId_code_key";
DROP TABLE IF EXISTS "attribute_values";
DROP INDEX IF EXISTS "attributes_code_key";
DROP TABLE IF EXISTS "attributes";
DROP TYPE IF EXISTS "AttributeType";
