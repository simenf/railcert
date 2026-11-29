"""Where the ERA knowledge graphs live and which repositories we mirror.

The endpoint is UAT today; set ERA_GRAPH_ENDPOINT to the production GraphDB when ERA publishes it.
"""
import os

ENDPOINT = os.environ.get("ERA_GRAPH_ENDPOINT", "https://graph.uat.data.test-era.europa.eu").rstrip("/")

# id -> (title, projected into D1?)
# EVR-KG and RINF-KG-2025 exist on the server but are not publicly readable (HTTP 401), so they are not listed.
REPOSITORIES = {
    "ERATV-KG": "Vehicle types (ERATV)",
    "ERA-Onto": "ERA ontology and concept schemes",
    "ERADIS-KG": "Interoperability and safety documents (ERADIS)",
    "rinf-plus": "Register of infrastructure (RINF)",
    "VKM-KG": "Vehicle keeper markings (VKM)",
    "era-lex": "Legislation references",
    "OCR-KG": "ERA OCR knowledge graph",
}

# Repositories that are large enough that the nightly job refreshes them less often.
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
