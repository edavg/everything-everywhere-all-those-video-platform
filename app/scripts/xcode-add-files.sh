#!/bin/bash
# Usa el Ruby y la gema xcodeproj que trae CocoaPods de Homebrew.
set -euo pipefail
POD_HOME="$(dirname "$(dirname "$(sed -n 's/.*exec "\(.*\)\/bin\/pod".*/\1\/bin\/pod/p' "$(command -v pod)")")")"
GEM_HOME="$POD_HOME" /opt/homebrew/opt/ruby/bin/ruby "$(dirname "$0")/xcode-add-files.rb" "$@"
