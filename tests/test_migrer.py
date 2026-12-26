import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import migrer as m  # noqa: E402


def test_a_copier():
    assert m.a_copier(5, None, None, None) == "copier" and m.a_copier(5, 6, None, None) == "copier"
    assert m.a_copier(5, 8, 6, 9) == "garder"        # rien de neuf dans l'ancien
    assert m.a_copier(5, 12, 6, 9) == "garder"       # modifié dans le nouveau : jamais écrasé
    assert m.a_copier(7, 8, 6, 9) == "copier"        # changé dans l'ancien pendant la copie
    assert m.a_copier(10, 8, 6, 9) == "copier" and m.a_copier(10, 12, 6, 9) == "conflit" and m.a_copier(10, None, 6, 9) == "copier"


def test_compte():
    c = m.compte_a_creer({"localId": "u", "email": "a@b.c", "passwordHash": "x", "providerUserInfo": [{"providerId": "google.com", "rawId": "1", "federatedId": "f"}, {"providerId": "autre"}]})
    assert c == {"localId": "u", "email": "a@b.c", "emailVerified": True, "providerUserInfo": [{"providerId": "google.com", "rawId": "1"}]}
