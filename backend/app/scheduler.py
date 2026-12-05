from __future__ import annotations

import logging

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger

from .config import SYNC_CRON_SCHEDULE
from .monarch_client import sync_monarch_holdings

logger = logging.getLogger(__name__)

_scheduler: AsyncIOScheduler | None = None


def start_scheduler() -> AsyncIOScheduler:
    global _scheduler
    if _scheduler is not None and _scheduler.running:
        return _scheduler

    scheduler = AsyncIOScheduler()
    try:
        trigger = CronTrigger.from_crontab(SYNC_CRON_SCHEDULE)
    except ValueError:
        logger.warning("Invalid SYNC_CRON_SCHEDULE '%s'; falling back to '0 2 * * *'", SYNC_CRON_SCHEDULE)
        trigger = CronTrigger.from_crontab("0 2 * * *")

    scheduler.add_job(
        sync_monarch_holdings,
        trigger=trigger,
        id="daily_monarch_sync",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    scheduler.start()
    _scheduler = scheduler
    logger.info("APScheduler started with cron schedule: %s", SYNC_CRON_SCHEDULE)
    return scheduler


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None and _scheduler.running:
        _scheduler.shutdown(wait=False)
        _scheduler = None
