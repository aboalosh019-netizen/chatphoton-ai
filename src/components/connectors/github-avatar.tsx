"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

const AVATAR_HOST = /^https:\/\/avatars\.githubusercontent\.com\//;

/** Renders the GitHub avatar only from GitHub's avatar CDN; otherwise the initial. */
export function GitHubAvatar({
  login,
  url,
  alt,
}: {
  readonly login: string;
  readonly url: string | null;
  readonly alt: string;
}) {
  const safeUrl = url && AVATAR_HOST.test(url) ? url : null;
  return (
    <Avatar size="lg">
      {safeUrl ? <AvatarImage src={safeUrl} alt={alt} referrerPolicy="no-referrer" /> : null}
      <AvatarFallback aria-hidden="true">{login.slice(0, 1).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}
