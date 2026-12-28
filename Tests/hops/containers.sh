# Two containers for the tests of hosts reached through another machine,
# brought up by the script that sources this with `work` (a directory
# mounted into both), `net` (their network, and the start of their names)
# and `port` (the box's here) set: `box`, with an ssh config that names
# `inner`, `locked` (a key with a passphrase), `proxied` and `jumped`, all
# of them the one behind it, which only the box has keys for. Both have
# bash and tmux. `box_config FILE` writes the ssh config of a client that
# knows the box alone; `containers_down` takes them away.
containers_down() {
  docker rm -f "$net-box" "$net-in" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
box_config() {
  cat > "$1" <<EOF
Host box
  HostName 127.0.0.1
  Port $port
  User t
  IdentityFile $work/id
  StrictHostKeyChecking no
  UserKnownHostsFile /dev/null
  LogLevel ERROR
EOF
}

ssh-keygen -q -t ed25519 -N '' -f "$work/id"
docker network create "$net" >/dev/null
setup='apk add -q openssh bash tmux >/dev/null 2>&1; ssh-keygen -A >/dev/null; adduser -D -s /bin/bash t; echo TERM=xterm > /home/t/.bash_profile; sed -i "s/^t:!/t:*/" /etc/shadow
sed -i "s/^AllowTcpForwarding.*/AllowTcpForwarding yes/" /etc/ssh/sshd_config; mkdir -p /home/t/.ssh /keys'
docker run -d --name "$net-in" --network "$net" -v "$work:/shared" alpine sh -c "$setup"'
echo inside > /etc/inside; cp /etc/ssh/ssh_host_ed25519_key.pub /shared/in.host
until [ -f /shared/box.pub ]; do sleep 0.1; done; cp /shared/box.pub /home/t/.ssh/authorized_keys
chown -R t /home/t/.ssh; touch /shared/in.ready; exec /usr/sbin/sshd -D -e' >/dev/null
docker run -d --name "$net-box" --network "$net" -p "127.0.0.1:$port:22" -v "$work:/shared" -e IN="$net-in" alpine sh -c "$setup"'
cd /home/t/.ssh; cp /shared/id.pub authorized_keys
ssh-keygen -q -t ed25519 -N "" -f work; ssh-keygen -q -t ed25519 -N "open sesame" -f locked
cat work.pub locked.pub > /shared/box.new; mv /shared/box.new /shared/box.pub
until [ -f /shared/in.ready ]; do sleep 0.1; done
for h in "$IN" localhost; do echo "$h $(cut -d" " -f1,2 /shared/in.host)"; done > known_hosts
ssh-keygen -q -H -f known_hosts; rm -f known_hosts.old
printf "Include more\nHost locked\n  HostName $IN\n  IdentityFile ~/.ssh/locked\nHost proxied\n  HostName $IN\n  ProxyCommand nc %%h %%p\nHost jumped\n  HostName localhost\n  ProxyJump inner\nHost *\n  User t\n  IdentityFile %%d/.ssh/work\n" > config
printf "Host inner\n  HostName $IN\n" > more
chown -R t /home/t/.ssh; chmod 600 config; touch /shared/box.ready; exec /usr/sbin/sshd -D -e' >/dev/null
for _ in $(seq 300); do [ -f "$work/box.ready" ] && break; sleep 0.1; done
[ -f "$work/box.ready" ] || { docker logs "$net-box" "$net-in" >&2; exit 1; }
for _ in $(seq 50); do nc -z 127.0.0.1 "$port" && break; sleep 0.1; done
