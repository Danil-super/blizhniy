#!/usr/bin/env bash
# Sourced by noninteractive Bash only during committed tests.
declare -A __blizh_coverage_names=() __blizh_coverage_ids=()
while IFS=$'\t' read -r __blizh_name __blizh_digest __blizh_id; do
  __blizh_coverage_names["$__blizh_name"]=1
  __blizh_coverage_ids["$__blizh_name:$__blizh_digest"]="$__blizh_id"
done < "$BLIZHNIY_SHELL_COVERAGE_DIRECTORY/targets.tsv"

__blizh_coverage_record() {
  local caller="$1" line="$2" name="${1##*/}"
  [[ -n "$caller" && "$caller" == "$0" && -n "${__blizh_coverage_names[$name]-}" ]] || return 0
  if [[ -z "${__blizh_coverage_file_id-}" ]]; then
    __blizh_coverage_file_id=unverified
    local source_fd="/proc/$BASHPID/fd/255" stamp
    # Read the interpreter's actual open source file, including exact copies used by fixture tests.
    stamp=$(/usr/bin/sha256sum -- "$source_fd" 2>/dev/null) || return 0
    __blizh_coverage_file_id="${__blizh_coverage_ids[$name:${stamp%% *}]-unverified}"
  fi
  if [[ "$__blizh_coverage_file_id" != unverified ]]; then
    printf '%s\t%s\n' "$__blizh_coverage_file_id" "$line" >> "$BLIZHNIY_SHELL_COVERAGE_DIRECTORY/points.tsv"
  fi
  return 0
}

set -T
trap '__blizh_coverage_record "${BASH_SOURCE[0]-}" "$LINENO"' DEBUG
