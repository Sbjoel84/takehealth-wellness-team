import { useState } from "react";
import { ErrorNote, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAction, useLoad } from "@/hooks/useLoad";
import { dayKey, query, timeText } from "@/services/ecosystem";

/** A day, and the facility's free times on it. Remount it (with a key) to check again. */
export const SlotPicker = ({
  facilityId,
  serviceId,
  slot,
  onSlot,
}: {
  facilityId: string;
  serviceId?: string;
  slot: string;
  onSlot: (slot: string) => void;
}) => {
  const [date, setDate] = useState(dayKey(1));
  const slots = useLoad<{ data: string[] }>(
    date ? `/api/directory/facilities/${facilityId}/slots${query({ date, serviceId })}` : null,
  );
  return (
    <div className="space-y-4">
      <Text
        label="Day"
        type="date"
        min={dayKey()}
        value={date}
        onChange={(v) => {
          setDate(v);
          onSlot("");
        }}
      />
      <div>
        <p className="mb-2 text-sm font-medium">Free times</p>
        {slots.error ? (
          <ErrorNote onRetry={slots.reload}>{slots.error}</ErrorNote>
        ) : slots.loading ? (
          <p className="text-sm text-muted-foreground">Checking…</p>
        ) : slots.data?.data.length ? (
          <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">
            {slots.data.data.map((s) => (
              <Button
                key={s}
                type="button"
                size="sm"
                aria-pressed={s === slot}
                variant={s === slot ? "default" : "outline"}
                onClick={() => onSlot(s)}
              >
                {timeText(s)}
              </Button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No free times that day. Try another one.</p>
        )}
      </div>
    </div>
  );
};

/** Moves a booking to another free time. */
export const MoveDialog = ({
  facilityId,
  serviceId,
  onClose,
  onMove,
}: {
  facilityId: string;
  serviceId?: string;
  onClose: () => void;
  onMove: (scheduledAt: string) => Promise<unknown>;
}) => {
  const [slot, setSlot] = useState("");
  const { busy, run } = useAction();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Choose another time</DialogTitle>
          <DialogDescription>Times are in Nigerian time.</DialogDescription>
        </DialogHeader>
        <SlotPicker facilityId={facilityId} serviceId={serviceId} slot={slot} onSlot={setSlot} />
        <DialogFooter>
          <Button disabled={!slot || busy} onClick={async () => (await run(() => onMove(slot), "Time changed")) && onClose()}>
            {busy ? "Moving…" : "Move booking"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
