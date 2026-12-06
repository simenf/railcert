"""Where the ERA knowledge graphs live and which repositories we mirror.

Each repository is read from the ERA server that publishes it (see REPOSITORIES).
"""
import os

# ERA runs two GraphDB servers. Production publishes RINF, the ontology, legislation and OCR; ERATV, ERADIS and
# VKM exist only on the test (UAT) server so far. Override either with ERA_GRAPH_PROD / ERA_GRAPH_UAT, or point one
# repository elsewhere with ERA_GRAPH_<REPO> (e.g. ERA_GRAPH_ERATV_KG once ERATV reaches production).
PROD = os.environ.get("ERA_GRAPH_PROD", "https://graph.data.era.europa.eu").rstrip("/")
UAT = os.environ.get("ERA_GRAPH_UAT", os.environ.get("ERA_GRAPH_ENDPOINT", "https://graph.uat.data.test-era.europa.eu")).rstrip("/")
ENDPOINT = UAT  # kept for callers that predate per-repository endpoints

# id -> (title, server). EVR-KG and RINF-KG-2025 are not publicly readable on either server (HTTP 401).
REPOSITORIES = {
    "ERATV-KG": ("Vehicle types (ERATV)", UAT),
    "ERA-Onto": ("ERA ontology and concept schemes", PROD),
    "ERADIS-KG": ("Interoperability and safety documents (ERADIS)", UAT),
    "rinf-plus": ("Register of infrastructure (RINF)", PROD),
    "VKM-KG": ("Vehicle keeper markings (VKM)", UAT),
    "era-lex": ("Legislation references", PROD),
    "OCR-KG": ("ERA OCR knowledge graph", PROD),
}


def endpoint(repo):
    override = os.environ.get("ERA_GRAPH_" + repo.upper().replace("-", "_"))
    return (override or REPOSITORIES[repo][1]).rstrip("/")


# What the nightly job downloads: only what the map and the ask app use. The large ones weekly.
MIRRORED = ["ERATV-KG", "ERA-Onto", "ERADIS-KG", "rinf-plus"]
WEEKLY = {"ERADIS-KG", "rinf-plus"}

ERA = "http://data.europa.eu/949/"
VPA = "http://w3id.org/vpa#"
VPA2 = "https://w3id.org/vpa#"
RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"
RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label"
RDFS_COMMENT = "http://www.w3.org/2000/01/rdf-schema#comment"
SKOS = "http://www.w3.org/2004/02/skos/core#"
DCT = "http://purl.org/dc/terms/"
TIME = "http://www.w3.org/2006/time#"
FOAF_NAME = "http://xmlns.com/foaf/0.1/name"
COUNTRY = "http://publications.europa.eu/resource/authority/country/"
