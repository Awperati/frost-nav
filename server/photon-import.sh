#!/bin/bash
# Imports the Australia Photon dump into an index in server/photon/data and logs the time. Run on the PC, then copy the index to the Pi.
cd "$(dirname "$0")"; export MSYS_NO_PATHCONV=1
t0=$(date +%s)
docker run --rm --name frost-photon-import -v "$(pwd -W)/photon:/photon-work" frost-photon bash -c 'zstd --stdout -d /photon-work/photon-dump-australia.jsonl.zst | java -Xmx3g -jar /photon/photon.jar import -import-file - -data-dir /photon-work/data -languages en -country-codes au' > photon/import.log 2>&1
echo "photon-import $(( $(date +%s) - t0 ))s" > photon/import-time.txt
