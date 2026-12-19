"""Run native schema migration as a separate, single deployment job."""

import asyncio

from main import storage


async def migrate():
    async with storage(migrate=True):
        pass


if __name__ == "__main__":
    asyncio.run(migrate())
