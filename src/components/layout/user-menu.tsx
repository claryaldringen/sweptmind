"use client";

import { useId, useState } from "react";
import { useSession } from "next-auth/react";
import { useApolloClient } from "@apollo/client/react";
import { useRouter } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Heart, LogOut, Settings, User } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import { useSidebarContext } from "@/components/layout/app-shell";
import { DonateDialog } from "@/components/donate/donate-dialog";
import { useIsNativeApp } from "@/hooks/use-is-native-app";
import { signOutAndCleanUp } from "@/lib/sign-out";

export function UserMenu() {
  const triggerId = useId();
  const { data: session } = useSession();
  const { t } = useTranslations();
  const { close: closeSidebar } = useSidebarContext();
  const router = useRouter();
  const client = useApolloClient();
  const [signingOut, setSigningOut] = useState(false);
  const [donateOpen, setDonateOpen] = useState(false);
  // Store rules don't allow donations outside Google Play / App Store
  const isNativeApp = useIsNativeApp();

  const initials = session?.user?.name
    ?.split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          id={triggerId}
          className="hover:bg-sidebar-accent flex items-center gap-3 rounded-md px-2 py-1.5 text-sm font-medium focus:outline-none"
        >
          <Avatar className="h-8 w-8">
            <AvatarImage src={session?.user?.image ?? undefined} />
            <AvatarFallback className="text-xs">
              {initials ?? <User className="h-4 w-4" />}
            </AvatarFallback>
          </Avatar>
          <span className="truncate">{session?.user?.name ?? t("common.user")}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <div className="px-2 py-1.5">
            <p className="text-sm font-medium">{session?.user?.name}</p>
            <p className="text-muted-foreground text-xs">{session?.user?.email}</p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              closeSidebar();
              router.push("/settings");
            }}
          >
            <Settings className="mr-2 h-4 w-4" />
            {t("sidebar.settings")}
          </DropdownMenuItem>
          {!isNativeApp && (
            <>
              <DropdownMenuSeparator />
              {/* Between Settings and Sign out, so a mis-tap doesn't sign anyone out */}
              <DropdownMenuItem onClick={() => setDonateOpen(true)}>
                <Heart className="mr-2 h-4 w-4 text-rose-500" />
                {t("donate.menuItem")}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={signingOut}
            onClick={() => {
              // Push, location reminders and cached data go with the session
              setSigningOut(true);
              signOutAndCleanUp({ client }).catch(() => setSigningOut(false));
            }}
          >
            <LogOut className="mr-2 h-4 w-4" />
            {t("common.signOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {!isNativeApp && <DonateDialog open={donateOpen} onOpenChange={setDonateOpen} />}
    </>
  );
}
