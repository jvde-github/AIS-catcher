#!/bin/bash
set -euo pipefail

# Check if directory argument is provided, otherwise use current directory
BASE_DIR="${1:-.}"
TARGET="Source/Web/WebDB.cpp"

# written beside the target and moved into place at the end: a failed bake leaves the last WebDB.cpp
OUTPUT_FILE="$TARGET.new"
TEMP_FILE=$(mktemp)
trap 'rm -f "$TEMP_FILE" "$OUTPUT_FILE"' EXIT

# Resolve BASE_DIR to absolute path
BASE_DIR=$(cd "$BASE_DIR" && pwd)
echo "Using base directory: $BASE_DIR"

# every file but the top lib/ build directory's, in the order std::string::compare has: find() searches by it
FILES=$(find "$BASE_DIR" -type f -not -path "$BASE_DIR/lib/*" | LC_ALL=C sort)
if [ -z "$FILES" ]; then
    echo "No files found in $BASE_DIR" >&2
    exit 1
fi

# Write header includes
cat > "$OUTPUT_FILE" << 'EOF'
/*
	Copyright(c) 2021-2026 jvde.github@gmail.com

	This program is free software: you can redistribute it and/or modify
	it under the terms of the GNU General Public License as published by
	the Free Software Foundation, either version 3 of the License, or
	(at your option) any later version.

	This program is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
	GNU General Public License for more details.

	You should have received a copy of the GNU General Public License
	along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

#include "WebDB.h"

#include <algorithm>

namespace WebDB
{

EOF

# Function to convert filename to valid C identifier
make_identifier() {
    echo "$1" | sed 's/[^a-zA-Z0-9]/_/g' | sed 's/^[0-9]/_&/'
}

# Function to get MIME type based on extension
get_mime_type() {
    local file="$1"
    local ext
    ext=$(echo "${file##*.}" | tr '[:upper:]' '[:lower:]')
    case "$ext" in
        "html"|"htm") echo "text/html" ;;
        "css")        echo "text/css" ;;
        "js")         echo "application/javascript" ;;
        "json")       echo "application/json" ;;
        "txt")        echo "text/plain" ;;
        "md")         echo "text/markdown" ;;
        "xml")        echo "application/xml" ;;
        "svg")        echo "image/svg+xml" ;;
        "jpg"|"jpeg") echo "image/jpeg" ;;
        "png")        echo "image/png" ;;
        "gif")        echo "image/gif" ;;
        "ico")        echo "image/x-icon" ;;
        "webp")       echo "image/webp" ;;
        *)            echo "application/octet-stream" ;;
    esac
}

# Process each file
process_file() {
    local file="$1"
    local relative_path="${file#$BASE_DIR/}"

    # Skip files outside BASE_DIR (path unchanged = no prefix stripped)
    if [ "$relative_path" = "$file" ]; then
        return
    fi

    echo "Processing: $relative_path"

    # Create C-friendly identifier
    local identifier
    identifier=$(make_identifier "$relative_path")
    local mime_type
    mime_type=$(get_mime_type "$file")

    # Compress the file content: zopfli writes smaller gzip than gzip -9, the same format
    if command -v zopfli >/dev/null; then zopfli -c "$file"; else gzip -9 -n < "$file"; fi > "$TEMP_FILE"
    # zopfli reports success for a file it cannot read
    [ -s "$TEMP_FILE" ] || { echo "Cannot compress $file" >&2; exit 1; }

    # Generate the C array data
    {
        echo "// File: $relative_path"
        echo "static const unsigned char data_${identifier}[] = {"
        xxd -i < "$TEMP_FILE"
        echo "};"
        echo "static const size_t size_${identifier} = sizeof(data_${identifier});"
        echo
    } >> "$OUTPUT_FILE"
}

# Export functions and variables
export -f process_file
export -f make_identifier
export -f get_mime_type
export OUTPUT_FILE
export BASE_DIR
export TEMP_FILE

while read -r f; do process_file "$f"; done <<< "$FILES"

# Write the table of files
cat >> "$OUTPUT_FILE" << 'EOF'

// in the order of their names' bytes, as find() searches it
static const FileData files[] = {
EOF

# Add each file to the table
while read -r file; do
    relative_path="${file#$BASE_DIR/}"
    # Skip files outside BASE_DIR
    if [ "$relative_path" = "$file" ]; then
        continue
    fi
    identifier=$(make_identifier "$relative_path")
    mime_type=$(get_mime_type "$file")
    echo "    {\"${relative_path}\", data_${identifier}, size_${identifier}, \"${mime_type}\"}," >> "$OUTPUT_FILE"
done <<< "$FILES"

# Close the table and namespace
cat >> "$OUTPUT_FILE" << 'EOF'
};

const FileData *find(const std::string &name) {
    const FileData *end = files + sizeof(files) / sizeof(files[0]);
    const FileData *f = std::lower_bound(files, end, name, [](const FileData &a, const std::string &n) { return n.compare(a.name) > 0; });
    return f != end && name == f->name ? f : nullptr;
}

} // namespace WebDB
EOF

mv "$OUTPUT_FILE" "$TARGET"
echo "Header file generated successfully at $TARGET"

# Print some statistics
echo "Statistics:"
echo "Total files processed: $(wc -l <<< "$FILES")"
echo "Output file size: $(stat -f %z "$TARGET" 2>/dev/null || stat -c %s "$TARGET") bytes"
