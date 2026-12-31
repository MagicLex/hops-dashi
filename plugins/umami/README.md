# A button in Umami that opens any CRM

A small change for [Umami](https://github.com/umami-software/umami), meant for its maintainers. It adds one optional setting, `SESSION_LINK_URL`, and with it a button on a visitor's profile. The code says nothing of hops-dashi.

- `0001-Add-an-optional-link-from-a-session-to-a-CRM.patch`: the change, for branch `dev` at `2412a08`
- `PULL_REQUEST.md`: the text for the pull request
- `screenshot.png`: the picture for it

Until Umami has it, apply it to your own build:

```bash
git clone --branch dev https://github.com/umami-software/umami.git
cd umami
git am /path/to/0001-Add-an-optional-link-from-a-session-to-a-CRM.patch
```

Then build Umami as usual, and start it with the address of your hops-dashi:

```
SESSION_LINK_URL=https://dashi.example.com/?umami={distinctId}&session={sessionId}
```

A visitor that your site never identified has no distinct ID, and then there is no button. The template `https://dashi.example.com/?session={sessionId}` shows it for every visitor.
