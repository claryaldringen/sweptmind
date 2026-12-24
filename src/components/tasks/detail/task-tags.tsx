"use client";

import { useMemo, useState } from "react";
import { X, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { getTagColorClasses } from "@/lib/tag-colors";
import { sortTagsByLastUsed } from "@/lib/sort-tags";
import type { Locale } from "@/lib/i18n/types";
import type { TaskTag as TaskTagType } from "./types";

/** Štítek v nabídce – navíc nese čas posledního použití, který určuje pořadí. */
type SelectableTag = TaskTagType & { lastUsedAt?: string | null };

interface TaskTagsProps {
  taskTags: TaskTagType[];
  allTags: SelectableTag[];
  onAddTag: (tagId: string) => Promise<void>;
  onRemoveTag: (tagId: string) => Promise<void>;
  onCreateAndAddTag: (name: string) => Promise<void>;
  addTagLabel: string;
  searchOrCreateTagLabel: string;
  createTagLabel: (name: string) => string;
  /** Jazyk aplikace – řídí abecední řazení nepoužitých štítků. */
  locale: Locale;
}

export function TaskTags({
  taskTags,
  allTags,
  onAddTag,
  onRemoveTag,
  onCreateAndAddTag,
  addTagLabel,
  searchOrCreateTagLabel,
  createTagLabel,
  locale,
}: TaskTagsProps) {
  const [tagPopoverOpen, setTagPopoverOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");

  // Naposledy použité štítky nabízíme jako první.
  const offeredTags = useMemo(
    () =>
      sortTagsByLastUsed(
        allTags.filter((tg) => !taskTags.some((tt) => tt.id === tg.id)),
        locale,
      ),
    [allTags, taskTags, locale],
  );

  function handleAddTag(tagId: string) {
    setTagPopoverOpen(false);
    onAddTag(tagId);
  }

  function handleCreateAndAddTag() {
    if (!newTagName.trim()) return;
    const name = newTagName.trim();
    setNewTagName("");
    setTagPopoverOpen(false);
    onCreateAndAddTag(name);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {taskTags.map((tag) => {
          const colors = getTagColorClasses(tag.color);
          return (
            <Badge
              key={tag.id}
              data-testid="task-tag"
              variant="secondary"
              className={cn("gap-1 pr-1", colors.bg, colors.text)}
            >
              {tag.name}
              <button
                data-testid="task-tag-remove"
                onClick={() => onRemoveTag(tag.id)}
                className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          );
        })}
      </div>
      <Popover open={tagPopoverOpen} onOpenChange={setTagPopoverOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" className="w-full justify-start gap-2">
            <Tag className="h-4 w-4" />
            {addTagLabel}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-0" align="start">
          <Command>
            <CommandInput
              placeholder={searchOrCreateTagLabel}
              value={newTagName}
              onValueChange={setNewTagName}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const trimmed = newTagName.trim();
                  if (!trimmed) return;
                  const existingMatch = allTags.find(
                    (tg) =>
                      tg.name.toLowerCase() === trimmed.toLowerCase() &&
                      !taskTags.some((tt) => tt.id === tg.id),
                  );
                  if (existingMatch) {
                    handleAddTag(existingMatch.id);
                  } else if (
                    !allTags.some((tg) => tg.name.toLowerCase() === trimmed.toLowerCase())
                  ) {
                    handleCreateAndAddTag();
                  }
                  e.preventDefault();
                }
              }}
            />
            <CommandList>
              <CommandEmpty>
                {newTagName.trim() && (
                  <button
                    onClick={handleCreateAndAddTag}
                    className="text-primary cursor-pointer text-sm"
                  >
                    {createTagLabel(newTagName.trim())}
                  </button>
                )}
              </CommandEmpty>
              <CommandGroup>
                {offeredTags.map((tag) => {
                  const colors = getTagColorClasses(tag.color);
                  return (
                    <CommandItem key={tag.id} onSelect={() => handleAddTag(tag.id)}>
                      <span className={cn("h-3 w-3 rounded-full", colors.bg)} />
                      {tag.name}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
