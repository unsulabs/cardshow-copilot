#!/bin/sh
set -eu
: "${OS:?}" "${BOX_PREFIX:?}" "${SINCE:?}"
for role in owner cashier; do
  "$OS" logs "$BOX_PREFIX-$role" --source sandbox --since 10m -n 1500 2>&1 |
  awk -v r="$role" -v s="$SINCE" '/\[ocsf\]/ && substr($1,2)+0>=s && /ALLOWED|DENIED/ && /:4386\/api\/agent\// {
    for(i=1;i<=NF;i++) if($i=="ALLOWED"||$i=="DENIED"){
      split($(i+2),p,":4386")
      if(p[2]~/^\/api\/agent\/[a-z\/]+$/)print $1,r,"OCSF",$i,$(i+1),p[2]
    }
  }'
done
