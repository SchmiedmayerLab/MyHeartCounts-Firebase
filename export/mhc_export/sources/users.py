# This source file is part of the MyHeart Counts project
#
# SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
# SPDX-License-Identifier: MIT

"""Export eligibility from the user documents and the exportExclusions collection: who may be exported at plan time."""

from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

WITHDRAWN = "hasWithdrawnFromStudy"
TO_BE_DELETED = "toBeDeleted"
HISTORICAL_STATE = "historicalUploadState"
USERS = "users"
EXCLUSIONS = "exportExclusions"  # see docs/export-exclusions.md
EXCLUSION_SCOPE = "scope"


@dataclass(frozen=True)
class UserFlags:
    uid: str
    exists: bool
    withdrawn: bool = False
    to_be_deleted: bool = False
    historical_state: str | None = None
    excluded_scopes: frozenset[str] = frozenset()

    @property
    def exclusion_reason(self) -> str | None:
        """Withdrawn participants and accounts that are gone or being deleted are never exported."""
        if not self.exists:
            return "no_account"
        if self.to_be_deleted:
            return "deletion_requested"
        if self.withdrawn:
            return "withdrawn"
        if "*" in self.excluded_scopes or "healthkit" in self.excluded_scopes:
            return "excluded"
        return None

    def exclusion_reason_for(self, sample_type: str) -> str | None:
        """The whole-user reason, or `excluded` when the exclusion names this sample type."""
        if (reason := self.exclusion_reason) is not None:
            return reason
        return "excluded" if f"healthkit/{sample_type}" in self.excluded_scopes else None

    @property
    def eligible(self) -> bool:
        return self.exclusion_reason is None

    @classmethod
    def from_document(cls, uid: str, data: dict[str, Any] | None, exclusion: dict[str, Any] | None = None) -> UserFlags:
        if data is None:
            return cls(uid, exists=False)
        state = data.get(HISTORICAL_STATE)
        scopes = (exclusion or {}).get(EXCLUSION_SCOPE)
        if not isinstance(scopes, list):
            scopes = []
        return cls(
            uid,
            exists=True,
            withdrawn=data.get(WITHDRAWN) is True,
            to_be_deleted=data.get(TO_BE_DELETED) is True,
            historical_state=state if isinstance(state, str) else None,
            excluded_scopes=frozenset(s for s in scopes if isinstance(s, str)),
        )


class UserFlagSource(Protocol):
    name: str

    def flags_for(self, uids: Iterable[str]) -> dict[str, UserFlags]: ...


class FirestoreUserFlags:
    """users/{uid} and exportExclusions/{uid} documents, read in batches."""

    name = "firestore"

    def __init__(self, project: str | None = None, client: Any | None = None, batch_size: int = 300) -> None:
        if client is None:
            from google.cloud import firestore

            client = firestore.Client(project=project)
        self._client = client
        self._batch_size = batch_size

    def _read(self, collection: str, uids: list[str], fields: list[str]) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        col = self._client.collection(collection)
        for start in range(0, len(uids), self._batch_size):
            refs = [col.document(uid) for uid in uids[start : start + self._batch_size]]
            for snap in self._client.get_all(refs, field_paths=fields):
                if snap.exists:
                    out[snap.id] = snap.to_dict()
        return out

    def flags_for(self, uids: Iterable[str]) -> dict[str, UserFlags]:
        ordered = sorted(set(uids))
        users = self._read(USERS, ordered, [WITHDRAWN, TO_BE_DELETED, HISTORICAL_STATE])
        exclusions = self._read(EXCLUSIONS, ordered, [EXCLUSION_SCOPE])
        return {uid: UserFlags.from_document(uid, users.get(uid), exclusions.get(uid)) for uid in ordered}


class FileUserFlags:
    """JSON for local runs and tests: {"users": {uid: fields}, "exportExclusions": {uid: fields}}, or the bare
    users object; a uid that is absent from users has no account."""

    name = "file"

    def __init__(self, path: Path) -> None:
        raw = json.loads(path.read_text())
        nested = USERS in raw
        self._docs: dict[str, dict[str, Any]] = raw[USERS] if nested else raw
        self._exclusions: dict[str, dict[str, Any]] = raw.get(EXCLUSIONS, {}) if nested else {}

    def flags_for(self, uids: Iterable[str]) -> dict[str, UserFlags]:
        return {uid: UserFlags.from_document(uid, self._docs.get(uid), self._exclusions.get(uid)) for uid in uids}
