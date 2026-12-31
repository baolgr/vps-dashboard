# Read by the terminals of the dashboard, in the place of ~/.bashrc: the same start as over SSH, then marks around each
# command, so that the page can tell a command from what it printed. The files of the account are not changed.
# The marks: https://gitlab.freedesktop.org/Per_Bothner/specifications/blob/master/proposals/semantic-prompts.md
# shellcheck shell=bash disable=SC1090,SC1091,SC2016,SC2164

if [ -r /etc/profile ]; then . /etc/profile; fi
for __vps_file in ~/.bash_profile ~/.bash_login ~/.profile; do
  if [ -r "$__vps_file" ]; then
    . "$__vps_file"
    break
  fi
done
unset __vps_file

if [ -n "${VPS_DASHBOARD_FOLDER:-}" ]; then cd -- "$VPS_DASHBOARD_FOLDER"; fi
unset VPS_DASHBOARD_FOLDER OLDPWD

__vps_ended() { printf '\e]133;D;%s\a' "$?"; }

# A program may change the prompt at any time (the environment of a Python project does): look at it again each time.
__vps_prompt() {
  case $PS1 in
    *'133;A'*) ;;
    *) PS1='\[\e]133;A;redraw=last;cl=line\a\]'$PS1'\[\e]133;B\a\]' ;;
  esac
  case $PS2 in
    *'133;A'*) ;;
    *) PS2='\[\e]133;A;k=s\a\]'$PS2'\[\e]133;B\a\]' ;;
  esac
  case ${PS0:-} in
    *'133;C'*) ;;
    *) PS0='\e]133;C\a'${PS0:-} ;;
  esac
}
PROMPT_COMMAND=(__vps_ended "${PROMPT_COMMAND[@]}" __vps_prompt)
