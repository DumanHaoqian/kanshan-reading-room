# Sourced by both Unix installers. The browser stores the reader's settings.
source_dir=$(CDPATH='' cd "$installer_dir/.." && pwd)
if [ ! -f "$source_dir/index.html" ] || [ ! -f "$source_dir/home.html" ] || [ ! -f "$source_dir/assets/kanshan/official-frames.js" ]; then
    printf '%s\n' 'Extract the entire archive before installing.' >&2
    exit 1
fi

prepare_install() {
    if [ -e "$1" ] && [ ! -f "$1/.kanshan-install" ]; then
        printf 'An unrelated file or folder exists at %s\n' "$1" >&2
        exit 1
    fi
    mkdir -p "$1"
    : > "$1/.kanshan-install"
}

copy_site() {
    mkdir -p "$1/assets"
    cp -R "$source_dir/assets/." "$1/assets/"
    for folder in src data music; do
        mkdir -p "$1/$folder"
        cp -R "$source_dir/$folder/." "$1/$folder/" || return 1
    done
    cp "$source_dir/index.html" "$source_dir/home.html" "$1/"
    mkdir -p "$1/scripts"
    for name in kanshan_server.py kanshan_agent.md kanshan_zhihu.py kanshan_oauth.py kanshan_voice.py; do
        cp "$source_dir/scripts/$name" "$1/scripts/" || return 1
    done
}
