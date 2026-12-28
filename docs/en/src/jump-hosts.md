# Jump hosts

A host whose `ProxyJump` names another `Host` entry of the same config is connected through Shellder's own master for that entry. The hop reuses the jump host's socket instead of opening a throw-away connection of its own, so the jump host is logged in to once, however many hosts go through it.

## Connecting and disconnecting

- **Connecting the inner host** connects the jump host as well. The jump host is brought up first, then the inner host is connected through it. While it waits, the inner host's status line says *Waiting for jump host …*.
- **Disconnecting the inner host** leaves the jump host connected: it is a connected host like any other now.
- **Disconnecting the jump host** takes the hosts behind it down with it, and so does *Close socket* on it.
- **A jump host that fails to connect** fails the hosts waiting for it with the same reason.

## The lock

The lock follows the same rules:

- locking the inner host locks its jump hosts;
- unlocking a jump host unlocks the hosts behind it.

## Where it shows

- The jump host's status line on its host page says which hosts go through it (*jump host for …*).
- The inner host's connection card shows *via …* after its address, and its Configuration card marks the `ProxyJump` as a host from the list.

## Chains and other hops

Chains, a `ProxyJump` through a host that itself has one, work the same way.

A hop that is not a `Host` entry, or one without a `ControlPath`, is left to ssh. Its questions are still answered by Shellder: the hop asks on the same terminal, before the host behind it, see [The prompt window](prompt-window.md#how-questions-are-answered).

Hosts whose jump hosts go round in a loop fail with that error.

A host that only another machine's ssh config names can be reached through that machine without an entry here, see [Hosts behind the task's machine](console-tabs.md#hosts-behind-the-tasks-machine).
