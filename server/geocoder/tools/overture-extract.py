# Pulls the Australian rows of Overture Maps Places (release 2026-11-18.0) into one JSON line per place. About 100-200 MB is read from the public S3 bucket (columns and row groups filtered), nothing else.
# Usage: pip install duckdb ; python overture-extract.py <out.jsonl>   (then src/overture.ts merges it into geocode.db)
import duckdb, os, sys
out = sys.argv[1]
con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs;")
con.execute("SET s3_region='us-west-2'")
con.execute("SET threads=4")
G = "s3://overturemaps-us-west-2/release/2026-11-18.0/theme=places/type=place/*"
con.execute(f"""COPY (
  SELECT id, names.primary AS name, taxonomy.primary AS cat, taxonomy.hierarchy[1] AS top, basic_category AS basic, round(confidence,3) AS conf, operating_status AS st,
    round(bbox.ymin, 6) lat, round(bbox.xmin, 6) lon, addresses[1].freeform AS addr, addresses[1].locality AS loc, addresses[1].postcode pc, addresses[1].region reg
  FROM read_parquet('{G}', hive_partitioning=1)
  WHERE bbox.xmin BETWEEN 96 AND 168 AND bbox.ymin BETWEEN -55 AND -9
    AND (addresses[1].country = 'AU' OR (addresses[1].country IS NULL AND bbox.xmin BETWEEN 112 AND 154.5 AND bbox.ymin BETWEEN -44 AND -9))
    AND names.primary IS NOT NULL AND confidence >= 0.25 AND coalesce(operating_status,'open') = 'open'
) TO '{out}' (FORMAT json)""")
print(con.execute(f"select count(*) from read_json('{out}')").fetchall())
