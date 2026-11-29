# A Fedora 44 controller for the integration scripts; see debian.Containerfile.
FROM registry.fedoraproject.org/fedora:44
# The image leaves out documentation; cli.sh looks for the manual.
RUN sed -i '/^tsflags=nodocs/d' /etc/dnf/dnf.conf \
 && dnf install -y \
      systemd sudo openssh-server openssh-clients procps-ng iproute passwd \
      python3 git-core acl ansible-core sshpass cockpit-bridge cockpit-ws \
      podman nftables \
 && dnf clean all
COPY make-rshared.service /etc/systemd/system/
# sudo opens a logind session (pam_systemd in system-auth): each sudo to
# root, as fleetctl's to fleet-unit, would mount /run/user/0 afresh and
# unmount it after, hiding the network namespaces root's podman keeps there
# (nodes.sh); lingering keeps it mounted from boot.
RUN systemctl enable make-rshared.service sshd \
 && mkdir -p /var/lib/systemd/linger && touch /var/lib/systemd/linger/root \
 && useradd -m fleet-it && echo 'fleet-it:ct-ssh-pass-4271' | chpasswd
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
